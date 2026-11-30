import { createRequire } from "node:module";
import neo4j from "neo4j-driver";
import { describe, expect, it } from "vitest";
import { normalize, toJson } from "@mcp-graph-explorer/normalizer";
import { createConverter, type RelateModule } from "../src/relate-values.ts";

const relate = createRequire(import.meta.url)("@relate/relate") as RelateModule;
const convert = createConverter(relate);

function query(cypher: string) {
  const conn = relate.Database.open(":memory:").connect();
  conn.query("CREATE (:A {name: 'a'})-[:R {w: 1}]->(:B {name: 'b'})");
  const result = conn.query(cypher);
  return { keys: result.columns, rows: result.rows.map((row) => result.columns.map((key) => convert(row[key]))) };
}

describe("Relate values", () => {
  it("become nodes, relationships and paths the normalizer understands", () => {
    const graph = normalize(query("MATCH p = (a:A)-[r]->(b) RETURN p"), "relate");
    expect(graph.nodes.map((n) => n.labels[0]).sort()).toEqual(["A", "B"]);
    expect(graph.edges).toHaveLength(1);
    expect(graph.edges[0]).toMatchObject({ type: "R", props: { w: 1 } });
    expect(graph.edges[0]!.source).toBe(graph.nodes.find((n) => n.labels[0] === "A")!.id);

    const run = query("MATCH (a:A)-[r]->() RETURN a, r");
    expect(neo4j.isNode(run.rows[0]![0] as object)).toBe(true);
    expect(neo4j.isRelationship(run.rows[0]![1] as object)).toBe(true);
  });
  it("show points and temporal values as other databases do", () => {
    const { rows } = query(
      "RETURN point({latitude: 60, longitude: 15}), date('2026-11-30'), datetime('2026-11-30T20:01:02+01:00'), " +
      "localdatetime('2026-11-30T20:01:02'), time('20:01:02+01:00'), localtime('20:01:02'), duration('P1M2D')",
    );
    expect(rows[0]!.map(toJson)).toEqual([
      { srid: 4326, x: 15, y: 60 },
      "2026-11-30",
      "2026-11-30T20:01:02+01:00",
      "2026-11-30T20:01:02",
      "20:01:02+01:00",
      "20:01:02",
      "P1M2DT",
    ]);
  });
  // Fails if an upgrade removes the marker that tells real entities apart.
  it("keep user maps and lists that only look like graph values", () => {
    const { rows } = query("MATCH (a:A) RETURN {kind: 'node', elementId: 'x'} AS m, [a, a, a] AS l");
    expect(rows[0]![0]).toEqual({ kind: "node", elementId: "x" });
    expect(neo4j.isPath(rows[0]![1] as object)).toBe(false);
    expect((rows[0]![1] as object[]).every((x) => neo4j.isNode(x))).toBe(true);
  });
});
