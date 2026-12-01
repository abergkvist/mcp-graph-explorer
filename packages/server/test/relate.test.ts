import { copyFileSync, mkdtempSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import neo4j from "neo4j-driver";
import { describe, expect, it } from "vitest";
import { normalize, toJson } from "@mcp-graph-explorer/normalizer";
import { adapterFor } from "../src/dialects/index.ts";
import { createRelateRunner } from "../src/relate-runner.ts";
import { createConverter, type RelateModule } from "../src/relate-values.ts";
import { readSchema } from "../src/schema.ts";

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

const store = fileURLToPath(new URL("../../../data/trains.rl", import.meta.url));

describe("Relate runner", () => {
  const runner = createRelateRunner(store);

  it("reads the example store and cuts at maxRows", async () => {
    const count = async (cypher: string) => (await runner.run(cypher)).rows[0]![0];
    expect(await count("MATCH (t:Trip) RETURN count(t)")).toBe(2949);
    expect(await count("MATCH (st:StopTime) RETURN count(st)")).toBe(28734);
    expect(await count("MATCH (s:Stop) WHERE s.stop_id IS NOT NULL RETURN count(s)")).toBe(619);
    expect(await count("MATCH (t1:Trip)-[:HAS_STOP_TIME]->()-[:NEXT_STOP]->()<-[:HAS_STOP_TIME]-(t2) WHERE t1 <> t2 RETURN count(*)")).toBe(0);
    expect(await count("MATCH (s:Stop) WHERE s.stop_id IS NULL AND NOT (s)-[:SECTION]-() RETURN count(s)")).toBe(0);
    const cut = await runner.run("MATCH (t:Trip) RETURN t.trip_id AS id LIMIT $n", { n: 5 }, 2);
    expect(cut).toMatchObject({ keys: ["id"], truncated: true });
    expect(cut.rows).toHaveLength(2);
  });
  // 84 trips share their route's number with other trips: it is then a line number, not a train number.
  it("gives a train number only to a trip that is alone on its route", async () => {
    const count = async (cypher: string) => (await runner.run(cypher)).rows[0]![0];
    expect(await count("MATCH (t:Trip) WHERE t.number IS NULL RETURN count(t)")).toBe(84);
    expect(await count("MATCH (t:Trip {number: '71'}) RETURN count(t)")).toBe(1);
  });
  it("has no departure where a trip ends, and says where one cannot board", async () => {
    const count = async (cypher: string) => (await runner.run(cypher)).rows[0]![0];
    expect(await count("MATCH (st:StopTime) WHERE NOT (st)-[:NEXT_STOP]->() AND (st.departure IS NOT NULL OR st.departure_minutes IS NOT NULL) RETURN count(st)")).toBe(0);
    expect(await count("MATCH (st:StopTime) WHERE NOT ()-[:NEXT_STOP]->(st) AND (st.arrival IS NOT NULL OR st.arrival_minutes IS NOT NULL) RETURN count(st)")).toBe(0);
    expect(await count("MATCH (st:StopTime {pickup_type: 1}) RETURN count(st)")).toBe(3214);
    expect(await count("MATCH (st:StopTime) WHERE st.pickup_type IS NULL OR st.drop_off_type IS NULL RETURN count(st)")).toBe(0);
  });
  it("rejects writes, also when asked to write", async () => {
    await expect(runner.run("CREATE (:X)", {}, 1000, true)).rejects.toThrow(/read-only mode/);
    expect(runner.accessMode).toBe("read");
  });
  it("passes the engine's own error on", async () => {
    await expect(runner.run("MATCH (n RETURN n")).rejects.toThrow(/syntax error/);
  });
  it("reads the whole schema, without sampling", async () => {
    const schema = await readSchema(runner, adapterFor("relate"));
    expect(schema.dialect).toBe("relate");
    expect(schema.notes).toEqual([]);
    expect(schema.labels.map((l) => l.label).sort()).toEqual(["Agency", "Route", "Stop", "StopTime", "Trip"]);
  }, 40_000);
  it("opens once for parallel first calls", async () => {
    let loads = 0;
    const fresh = createRelateRunner(store, async () => (loads++, relate));
    await Promise.all([fresh.run("RETURN 1"), fresh.run("RETURN 1")]);
    expect(loads).toBe(1);
  });
  // Relate cannot close a connection, and after some 12,000 of them every query fails.
  it("reuses its connections, also after a failed query", async () => {
    let connections = 0;
    const counting = {
      ...relate,
      Database: {
        open: (...args: Parameters<typeof relate.Database.open>) => {
          const db = relate.Database.open(...args);
          return { connect: () => (connections++, db.connect()) };
        },
      },
    } as unknown as RelateModule;
    const reusing = createRelateRunner(store, async () => counting);
    for (let i = 0; i < 20; i++) await reusing.run("RETURN 1");
    await expect(reusing.run("MATCH (n RETURN n")).rejects.toThrow(/syntax error/);
    await reusing.run("RETURN 1");
    expect(connections).toBe(1);
    await Promise.all([reusing.run("RETURN 1"), reusing.run("RETURN 1")]);
    await Promise.all([reusing.run("RETURN 1"), reusing.run("RETURN 1")]);
    expect(connections).toBe(2); // queries still run side by side
  });
  it("names a store it cannot open, and tries again next time", async () => {
    const path = join(mkdtempSync(join(tmpdir(), "gx-relate-")), "later.rl");
    const late = createRelateRunner(path);
    await expect(late.run("RETURN 1")).rejects.toThrow(`Cannot open the Relate store ${path}`);
    copyFileSync(store, path);
    await expect(late.run("RETURN 1")).resolves.toMatchObject({ keys: ["1"] });
  });
  it("explains a library that does not load", async () => {
    const broken = createRelateRunner(store, async () => { throw new Error("GLIBC_2.39 not found"); });
    await expect(broken.run("RETURN 1")).rejects.toThrow(/GLIBC_2.39 not found[\s\S]*GRAPH_URI/);
  });
});
