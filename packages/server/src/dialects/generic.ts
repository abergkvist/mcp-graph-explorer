// Portable Cypher for the schema, for dialects without a better way. Start here for a new database.
import { toJson } from "@mcp-graph-explorer/normalizer";
import neo4j from "neo4j-driver";
import type { QueryRunner } from "../runner.ts";
import type { LabelData, Marks, PropertyData, SchemaData } from "./types.ts";

const MAX_ROWS = 100_000;
/** For reading the whole database, so that the answer still arrives before the MCP client gives up. */
const FULL_READ_MS = 20_000;

// These read the whole database, so that no label or property is missed.
const NODE_LABELS = "MATCH (n) UNWIND CASE WHEN size(labels(n)) = 0 THEN [null] ELSE labels(n) END AS label";
const FULL = {
  counts: `${NODE_LABELS} RETURN label, count(*) AS count`,
  properties: `${NODE_LABELS} UNWIND keys(n) AS key RETURN label, key, collect(DISTINCT valueType(n[key])) AS types`,
  relationships: "MATCH (a)-[r]->(b) RETURN labels(a) AS from, type(r) AS type, labels(b) AS to, count(*) AS count",
  relationshipProperties:
    "MATCH ()-[r]->() UNWIND keys(r) AS key RETURN type(r) AS type, key, collect(DISTINCT valueType(r[key])) AS types",
};

// Used when the full reads fail or take too long. Needs no valueType.
const SAMPLE = {
  nodes: "MATCH (n) WITH n LIMIT 10000 RETURN labels(n), properties(n)",
  relationships: "MATCH (a)-[r]->(b) WITH a, r, b LIMIT 10000 RETURN labels(a), type(r), labels(b), properties(r)",
};
const SAMPLE_NOTE =
  "Based on the first 10,000 nodes and relationships: the schema may be incomplete and counts are of the sample.";

/** Gives up on a full read. A query already sent ends with the runner's own timeout. */
export async function withinBudget<T>(work: (expired: () => boolean) => Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  let expired = false;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      reject(new Error("Reading the whole database took too long"));
    }, FULL_READ_MS);
  });
  try {
    return await Promise.race([work(() => expired), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

const num = (value: unknown) => Number(toJson(value));
const orNull = (labels: string[]) => (labels.length ? labels : [null]);

/** Collects the rows of the queries into one entry per label. */
function collector() {
  const labels = new Map<string | null, {
    count: number;
    properties: Map<string, Set<string>>;
    outgoing: Map<string, { to: Set<string>; count: number }>;
  }>();
  const relationships = new Map<string, Map<string, Set<string>>>();
  const label = (name: string | null) => {
    let found = labels.get(name);
    if (!found) labels.set(name, (found = { count: 0, properties: new Map(), outgoing: new Map() }));
    return found;
  };
  const addTypes = (properties: Map<string, Set<string>>, key: string, types: string[]) => {
    const found = properties.get(key) ?? new Set<string>();
    properties.set(key, found);
    for (const type of types) found.add(type);
  };
  const list = (properties: Map<string, Set<string>> = new Map()): PropertyData[] =>
    [...properties].map(([name, types]) => ({ name, types: [...types].sort() }));

  return {
    count: (name: string | null, count: number) => { label(name).count += count; },
    property: (name: string | null, key: string, types: string[]) => addTypes(label(name).properties, key, types),
    relationship(from: string[], type: string, to: string[], count: number) {
      for (const name of orNull(from)) {
        const outgoing = label(name).outgoing;
        const found = outgoing.get(type) ?? { to: new Set<string>(), count: 0 };
        outgoing.set(type, found);
        for (const target of to) found.to.add(target);
        found.count += count;
      }
    },
    relationshipProperty(type: string, key: string, types: string[]) {
      const properties = relationships.get(type) ?? new Map<string, Set<string>>();
      relationships.set(type, properties);
      addTypes(properties, key, types);
    },
    labels: (): LabelData[] =>
      [...labels].map(([name, entry]) => ({
        label: name,
        count: entry.count,
        properties: list(entry.properties),
        outgoing: [...entry.outgoing].map(([type, { to, count }]) => ({
          type, to: [...to].sort(), count, properties: list(relationships.get(type)),
        })),
      })),
  };
}

async function readFull(runner: QueryRunner, expired: () => boolean): Promise<SchemaData> {
  let truncated = false;
  const read = async (cypher: string) => {
    if (expired()) throw new Error("Reading the whole database took too long");
    const result = await runner.run(cypher, {}, MAX_ROWS);
    truncated ||= result.truncated;
    return result.rows;
  };
  const found = collector();
  for (const [label, count] of await read(FULL.counts)) found.count(label as string | null, num(count));
  for (const [label, key, types] of await read(FULL.properties)) found.property(label as string | null, key as string, types as string[]);
  for (const [from, type, to, count] of await read(FULL.relationships)) found.relationship(from as string[], type as string, to as string[], num(count));
  for (const [type, key, types] of await read(FULL.relationshipProperties)) found.relationshipProperty(type as string, key as string, types as string[]);
  return { labels: found.labels(), notes: truncated ? [`The schema is cut at ${MAX_ROWS} rows per query.`] : [] };
}

/** The type name of a driver value, as valueType would give it. */
function typeName(value: unknown): string {
  if (typeof value === "string") return "STRING";
  if (typeof value === "boolean") return "BOOLEAN";
  if (neo4j.isInt(value) || typeof value === "bigint") return "INTEGER";
  if (typeof value === "number") return "FLOAT";
  if (neo4j.isDate(value)) return "DATE";
  if (neo4j.isDateTime(value)) return "DATE_TIME";
  if (neo4j.isLocalDateTime(value)) return "LOCAL_DATE_TIME";
  if (neo4j.isTime(value)) return "TIME";
  if (neo4j.isLocalTime(value)) return "LOCAL_TIME";
  if (neo4j.isDuration(value)) return "DURATION";
  if (neo4j.isPoint(value)) return "POINT";
  return Array.isArray(value) || ArrayBuffer.isView(value) ? "LIST" : "MAP";
}

async function readSample(runner: QueryRunner): Promise<SchemaData> {
  const found = collector();
  for (const [labels, props] of (await runner.run(SAMPLE.nodes, {}, MAX_ROWS)).rows) {
    for (const label of orNull(labels as string[])) {
      found.count(label, 1);
      for (const [key, value] of Object.entries(props as object)) found.property(label, key, [typeName(value)]);
    }
  }
  for (const [from, type, to, props] of (await runner.run(SAMPLE.relationships, {}, MAX_ROWS)).rows) {
    found.relationship(from as string[], type as string, to as string[], 1);
    for (const [key, value] of Object.entries(props as object)) found.relationshipProperty(type as string, key, [typeName(value)]);
  }
  return { labels: found.labels(), notes: [SAMPLE_NOTE] };
}

/** Names what exists but is not in a sampled schema, for databases that can list their names. */
export async function missingNames(runner: QueryRunner, labels: LabelData[]): Promise<string[]> {
  const notes: string[] = [];
  const note = async (title: string, cypher: string, seen: Set<unknown>) => {
    // A database without these procedures still gets the sample.
    const rows = await runner.run(cypher, {}, MAX_ROWS).then((result) => result.rows, () => []);
    const missing = rows.map((row) => row[0] as string).filter((name) => !seen.has(name)).sort();
    if (missing.length) notes.push(`${title} not in the sample: ${missing.join(", ")}`);
  };
  await note("Labels", "CALL db.labels()", new Set(labels.map((l) => l.label)));
  await note("Relationship types", "CALL db.relationshipTypes()", new Set(labels.flatMap((l) => l.outgoing.map((o) => o.type))));
  return notes;
}

/** Marks a single node property; unique wins over indexed. */
export function addMark(marks: Marks, labels: unknown, properties: unknown, mark: "unique" | "indexed") {
  const only = (value: unknown) => (Array.isArray(value) ? (value.length === 1 ? value[0] : undefined) : value);
  const label = only(labels);
  const property = only(properties);
  if (typeof label !== "string" || typeof property !== "string") return; // composite, or not on a property
  const key = JSON.stringify([label, property]);
  if (marks.get(key) !== "unique") marks.set(key, mark);
}

/** The rows of a result by column name. */
export const records = ({ keys, rows }: { keys: string[]; rows: unknown[][] }) =>
  rows.map((row) => Object.fromEntries(keys.map((key, i) => [key, row[i]])));

/** Index and unique marks as Neo4j and ArcadeDB show them. */
export async function showMarks(runner: QueryRunner): Promise<Marks> {
  const marks: Marks = new Map();
  for (const row of records(await runner.run("SHOW INDEXES", {}, MAX_ROWS))) {
    if (row.entityType === "NODE") addMark(marks, row.labelsOrTypes, row.properties, "indexed");
  }
  for (const row of records(await runner.run("SHOW CONSTRAINTS", {}, MAX_ROWS))) {
    if (row.entityType === "NODE" && /UNIQUENESS|NODE_KEY/.test(String(row.type))) {
      addMark(marks, row.labelsOrTypes, row.properties, "unique");
    }
  }
  return marks;
}

export interface GenericOptions {
  /** Whether db.labels() and db.relationshipTypes() exist. */
  listsNames: boolean;
  readMarks: (runner: QueryRunner) => Promise<Marks>;
}

/** Sets each property's mark; a schema without them is still of use. */
export async function applyMarks(runner: QueryRunner, schema: SchemaData, readMarks: GenericOptions["readMarks"]): Promise<SchemaData> {
  try {
    const marks = await readMarks(runner);
    for (const { label, properties } of schema.labels) {
      for (const property of properties) property.mark = marks.get(JSON.stringify([label, property.name]));
    }
  } catch {
    schema.notes.push("Indexes and constraints could not be read.");
  }
  return schema;
}

export async function readGeneric(runner: QueryRunner, { listsNames, readMarks }: GenericOptions): Promise<SchemaData> {
  let schema: SchemaData;
  try {
    schema = await withinBudget((expired) => readFull(runner, expired));
  } catch {
    schema = await readSample(runner);
    if (listsNames) schema.notes.push(...await missingNames(runner, schema.labels));
  }
  return applyMarks(runner, schema, readMarks);
}
