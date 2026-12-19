import { toJson, type Json, type SchemaNames } from "@mcp-graph-explorer/normalizer";
import type { DialectAdapter, LabelData, PropertyData } from "./dialects/index.ts";
import type { QueryRunner } from "./runner.ts";

export interface Schema {
  dialect: string;
  labels: { label: string | null; count: number; properties: string[]; outgoing: string[] }[];
  notes: string[];
}

const SAMPLE_SIZE = 1000;
const MAX_LISTED_VALUES = 10;
const EXAMPLES_MS = 10_000;

const clip = (value: Json): Json => {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  return text.length > 80 ? `${text.slice(0, 80)}…` : value;
};

const quote = (name: string) => `\`${name.replaceAll("`", "``")}\``;
/** A name as it must be written in Cypher, so that the model can copy it. */
const written = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : quote(name));

/** Per property: all values if there are few that repeat, since one filters on those; else three examples. */
async function examples(runner: QueryRunner, cypher: string): Promise<Map<string, string>> {
  // Examples are extra: without them the schema is still of use.
  const rows = await runner.run(cypher, {}, SAMPLE_SIZE).then((result) => result.rows, () => []);
  const seen = new Map<string, { values: Set<string>; occurrences: number }>();
  for (const [props] of rows as [Record<string, unknown>][]) {
    for (const [key, value] of Object.entries(props)) {
      const found = seen.get(key) ?? { values: new Set<string>(), occurrences: 0 };
      seen.set(key, found);
      found.values.add(JSON.stringify(clip(toJson(value))));
      found.occurrences++;
    }
  }
  return new Map([...seen].map(([key, { values, occurrences }]) => {
    const few = values.size <= MAX_LISTED_VALUES && occurrences >= values.size * 2;
    return [key, few ? `values seen: ${[...values].join(", ")}` : `e.g. ${[...values].slice(0, 3).join(", ")}`];
  }));
}

const byName = (a: string, b: string) => a.localeCompare(b);
const typeText = (types: string[]) => types.map((type) => type.replaceAll(" NOT NULL", "")).join(" | ");
const sorted = (properties: PropertyData[]) => [...properties].sort((a, b) => byName(a.name, b.name));

function propertyText({ name, types, mark }: PropertyData, found?: string): string {
  return `${written(name)}: ${typeText(types)}${mark ? ` (${mark})` : ""}${found ? `, ${found}` : ""}`;
}

function outgoingText(outgoing: LabelData["outgoing"][number], found: Map<string, string>): string {
  const properties = sorted(outgoing.properties)
    .map(({ name, types }) => [`${written(name)}: ${typeText(types)}`, found.get(name)].filter(Boolean).join(" "))
    .join("; ");
  const target = outgoing.to.length ? `:${outgoing.to.map(written).join("|")}` : "";
  return `-[:${written(outgoing.type)}${properties ? ` {${properties}}` : ""}]->(${target}) x${outgoing.count}`;
}

export async function readSchema(runner: QueryRunner, adapter: DialectAdapter): Promise<Schema> {
  await runner.run("RETURN 1"); // an unreachable database fails here, once, and not at every fallback
  const { labels, notes } = await adapter.readSchema(runner);

  const started = Date.now();
  let skipped = false;
  const examplesWithinBudget = async (cypher: string): Promise<Map<string, string>> => {
    if (Date.now() - started < EXAMPLES_MS) return examples(runner, cypher);
    skipped = true;
    return new Map();
  };

  const relationships = new Map<string, Map<string, string>>();
  for (const { type } of labels.flatMap((l) => l.outgoing)) {
    if (relationships.has(type)) continue;
    relationships.set(type, await examplesWithinBudget(`MATCH ()-[r:${quote(type)}]->() WITH r LIMIT ${SAMPLE_SIZE} RETURN properties(r)`));
  }

  const out: Schema["labels"] = [];
  for (const entry of [...labels].sort((a, b) => b.count - a.count || byName(a.label ?? "", b.label ?? ""))) {
    const found = entry.label === null
      ? new Map<string, string>()
      : await examplesWithinBudget(`MATCH (n:${quote(entry.label)}) WITH n LIMIT ${SAMPLE_SIZE} RETURN properties(n)`);
    out.push({
      label: entry.label === null ? null : written(entry.label),
      count: entry.count,
      properties: sorted(entry.properties).map((p) => propertyText(p, found.get(p.name))),
      outgoing: [...entry.outgoing].sort((a, b) => byName(a.type, b.type)).map((o) => outgoingText(o, relationships.get(o.type)!)),
    });
  }
  if (skipped) notes.push("Some example values are missing: reading them took too long.");
  return { dialect: adapter.name, labels: out, notes };
}

/** Only names, without the example values that make readSchema slow. */
export async function readNames(runner: QueryRunner, adapter: DialectAdapter): Promise<SchemaNames> {
  const { labels } = await adapter.readSchema(runner);
  const names: SchemaNames = { labels: [], relationshipTypes: [], nodeProperties: {}, relationshipProperties: {} };
  const merge = (into: Record<string, string[]>, key: string, properties: PropertyData[]) =>
    (into[key] = [...new Set([...(into[key] ?? []), ...properties.map((p) => p.name)])].sort(byName));
  for (const entry of labels) {
    if (entry.label !== null) names.labels.push(entry.label);
    merge(names.nodeProperties, entry.label ?? "", entry.properties);
    for (const { type, properties } of entry.outgoing) {
      if (!names.relationshipTypes.includes(type)) names.relationshipTypes.push(type);
      merge(names.relationshipProperties, type, properties);
    }
  }
  names.labels.sort(byName);
  names.relationshipTypes.sort(byName);
  return names;
}
