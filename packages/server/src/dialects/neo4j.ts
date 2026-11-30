import { toJson } from "@mcp-graph-explorer/normalizer";
import type { QueryRunner } from "../runner.ts";
import { applyMarks, missingNames, readGeneric, showMarks, withinBudget } from "./generic.ts";
import type { DialectAdapter, PropertyData, SchemaData } from "./types.ts";

// APOC gives counts, types and what each relationship connects in one call. schema.ts makes the text.
// Index marks come from SHOW: APOC also marks each property of a composite index.
const APOC = "CALL apoc.meta.schema($config) YIELD value RETURN value";

interface ApocProperty { type: string }
interface ApocEntry {
  type: "node" | "relationship";
  count: number;
  properties: Record<string, ApocProperty>;
  relationships?: Record<string, { direction: "in" | "out"; count: number; labels: string[]; properties: Record<string, ApocProperty> }>;
}

const properties = (found: Record<string, ApocProperty>): PropertyData[] =>
  Object.entries(found).map(([name, { type }]) => ({ name, types: [type] }));

async function readApoc(runner: QueryRunner, config: Record<string, unknown>): Promise<SchemaData> {
  const { rows } = await runner.run(APOC, { config });
  const entries = Object.entries(toJson(rows[0]?.[0] ?? {}) as unknown as Record<string, ApocEntry>);
  const labels = entries.filter(([, entry]) => entry.type === "node").map(([label, entry]) => ({
    label,
    count: entry.count,
    properties: properties(entry.properties),
    outgoing: Object.entries(entry.relationships ?? {})
      .filter(([, relationship]) => relationship.direction === "out")
      .map(([type, relationship]) => ({
        type,
        to: [...relationship.labels].sort(),
        count: relationship.count,
        properties: properties(relationship.properties),
      })),
  }));
  // APOC leaves out nodes without labels, so name the types that would otherwise vanish with them.
  const listed = new Set(labels.flatMap((label) => label.outgoing.map((o) => o.type)));
  const unlisted = entries.filter(([name, entry]) => entry.type === "relationship" && !listed.has(name)).map(([name]) => name).sort();
  return { labels, notes: unlisted.length ? [`Relationship types only from nodes without labels: ${unlisted.join(", ")}`] : [] };
}

/** All of the database with APOC; else APOC's sampling; else, as without APOC, the generic queries. */
async function readSchema(runner: QueryRunner): Promise<SchemaData> {
  try {
    return await applyMarks(runner, await withinBudget(() => readApoc(runner, { sample: -1 })), showMarks);
  } catch {
    try {
      const sampled = await readApoc(runner, {});
      sampled.notes.push("Based on APOC's sampling: the schema may be incomplete.", ...await missingNames(runner, sampled.labels));
      return await applyMarks(runner, sampled, showMarks);
    } catch {
      return readGeneric(runner, { listsNames: true, readMarks: showMarks });
    }
  }
}

export const neo4j: DialectAdapter = {
  name: "neo4j",
  idExpr: (v) => `elementId(${v})`,
  toIdParam: (id) => id || undefined,
  readSchema,
};
