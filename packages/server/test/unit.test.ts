import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import neo4j from "neo4j-driver";
import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.ts";
import { adapterFor } from "../src/dialects/index.ts";
import { applyLimits } from "../src/limits.ts";
import { readSchema } from "../src/schema.ts";
import type { SchemaData } from "../src/dialects/index.ts";
import { queryData, runCypher } from "../src/query.ts";
import { createSelectionStore } from "../src/selection.ts";
import { summarize } from "../src/summary.ts";
import { createViewQueryStore } from "../src/view-query.ts";
import type { GraphResult, Json } from "@mcp-graph-explorer/normalizer";
import type { QueryRunner, RunResult } from "../src/runner.ts";
import { toDriverParams } from "../src/runner.ts";

describe("config, dialects and parameters", () => {
  it("sends safe integers as driver integers, floats unchanged", () => {
    const p = toDriverParams({ n: 5, x: 1.5, list: [2], m: { k: 3 }, s: "5" });
    expect(neo4j.isInt(p.n as object)).toBe(true);
    expect(p.x).toBe(1.5);
    expect(neo4j.isInt((p.list as object[])[0]!)).toBe(true);
    expect(neo4j.isInt((p.m as { k: object }).k)).toBe(true);
    expect(p.s).toBe("5");
  });
  it("leaves driver values in parameters untouched", () => {
    const id = neo4j.int(7);
    expect((toDriverParams({ ids: [id] }).ids as unknown[])[0]).toBe(id);
  });
  it("maps ids per dialect", () => {
    expect(adapterFor("neo4j").idExpr("a")).toBe("elementId(a)");
    expect(adapterFor("neo4j").toIdParam("4:abc:1")).toBe("4:abc:1");
    expect(adapterFor("memgraph").idExpr("a")).toBe("id(a)");
    expect(adapterFor("memgraph").toIdParam("12")).toEqual(neo4j.int(12));
    expect(adapterFor("memgraph").toIdParam("4:abc:1")).toBeUndefined();
    expect(adapterFor("arcadedb").name).toBe("arcadedb");
    expect(adapterFor("arcadedb").idExpr("a")).toBe("elementId(a)");
  });
  it("is read-only unless write mode is chosen explicitly", () => {
    expect(loadConfig({}).accessMode).toBe("read");
    expect(loadConfig({ GRAPH_ACCESS_MODE: "write" }).accessMode).toBe("write");
    expect(() => loadConfig({ GRAPH_ACCESS_MODE: "rw" })).toThrow(/GRAPH_ACCESS_MODE/);
    expect(loadConfig({ GRAPH_DIALECT: "arcadedb" }).dialect).toBe("arcadedb");
    expect(() => loadConfig({ GRAPH_DIALECT: "arango" })).toThrow(/neo4j, memgraph, arcadedb/);
  });
});

function graph(count: number, links: [string, string][] = [], rows: Json[][] = []): GraphResult {
  return {
    nodes: Array.from({ length: count }, (_, i) => ({ id: `n${i}`, labels: ["Station"], props: { name: `S${i}` } })),
    edges: links.map(([source, target], i) => ({ id: `r${i}`, type: "CONNECTS", source, target, props: {} })),
    table: { columns: rows.length ? ["c"] : [], rows },
    meta: { danglingEdges: 0, truncated: [], autoConnectedEdges: 0, dialect: "neo4j" },
  };
}

describe("limits and summary", () => {
  it("drops edges whose endpoints were cut", () => {
    const r = applyLimits(graph(3, [["n0", "n1"], ["n1", "n2"]]), { maxNodes: 2, maxEdges: 10, maxStructuredChars: 1e6 });
    expect(r.nodes).toHaveLength(2);
    expect(r.edges).toHaveLength(1);
    expect(r.meta.truncated).toContain("nodes");
  });
  it("fits structured content under the size limit", () => {
    const big = graph(200, [], Array.from({ length: 1000 }, () => ["x".repeat(5000)]));
    const r = applyLimits(big);
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(140_000);
    expect(r.meta.truncated).toEqual(expect.arrayContaining(["properties"]));
  });
  it("summarizes without sending the whole graph", () => {
    const text = summarize(graph(400, [], Array.from({ length: 80 }, (_, i) => [i])));
    expect(text).toContain("400 nodes");
    expect(text).toContain("(30 more rows not shown)");
    expect(text.length).toBeLessThan(5000);
  });
});

const { Node, Relationship } = neo4j.types;
const node = (id: number) => new Node(neo4j.int(id), ["Station"], {}, `n${id}`);
const rel = new Relationship(neo4j.int(9), neo4j.int(1), neo4j.int(2), "CONNECTS", {}, "r9", "n1", "n2");

function fakeRunner(answer: unknown[][], accessMode: "read" | "write" = "read") {
  const calls: { cypher: string; write: boolean }[] = [];
  const runner: QueryRunner = {
    accessMode,
    async run(cypher, _params, _maxRows, write = false): Promise<RunResult> {
      calls.push({ cypher, write });
      if (cypher.includes("IN $ids")) return { keys: ["r"], rows: [[rel]], truncated: false };
      return { keys: ["a", "b"], rows: answer, truncated: false, changes: write ? { nodesCreated: 1 } : undefined };
    },
    runShow: async () => ({ keys: [], rows: [], truncated: false }),
    close: async () => {},
  };
  return { runner, calls };
}

describe("runCypher", () => {
  const adapter = adapterFor("neo4j");
  const run = async (answer: unknown[][], connect?: "auto" | boolean) => {
    const fake = fakeRunner(answer);
    const result = await runCypher(fake.runner, adapter, { answer_query: "Q", connect });
    return { result, calls: fake.calls.length };
  };

  it("auto-connects only when the result has no relationships of its own", async () => {
    const bare = await run([[node(1), node(2)]]);
    expect(bare.calls).toBe(2);
    expect(bare.result.meta.autoConnectedEdges).toBe(1);
    expect((await run([[node(1), rel]])).calls).toBe(1);
    expect((await run([[node(1), rel]], true)).calls).toBe(2);
    expect((await run([[node(1), node(2)]], false)).calls).toBe(1);
  });
  it("never writes, also when the server is in write mode", async () => {
    const fake = fakeRunner([[1, 2]], "write");
    await runCypher(fake.runner, adapter, { answer_query: "A", context_query: "C" });
    expect(fake.calls.map((c) => c.write)).toEqual([false, false]);
  });
});

describe("queryData", () => {
  const adapter = adapterFor("neo4j");

  it("returns the data within the limits and notes the cut", async () => {
    const many = Array.from({ length: 300 }, (_, i) => [node(i + 1)]);
    const out = await queryData(fakeRunner(many).runner, adapter, { query: "Q" });
    const data = JSON.parse(out);
    expect(out.length).toBeLessThanOrEqual(20_000);
    expect(data.nodes.length).toBeGreaterThan(0);
    expect(data.nodes.length).toBeLessThanOrEqual(100);
    expect(data.truncated).toContain("nodes");
    expect(data).not.toHaveProperty("changes");
  });
  it("reports a committed write without rows", async () => {
    const fake = fakeRunner([], "write");
    const data = JSON.parse(await queryData(fake.runner, adapter, { query: "Q" }));
    expect(fake.calls.map((c) => c.write)).toEqual([true]);
    expect(data.changes).toEqual({ nodesCreated: 1 });
  });
  it("says that a write was committed even if processing the result fails", async () => {
    const broken = fakeRunner(null as unknown as unknown[][], "write");
    await expect(queryData(broken.runner, adapter, { query: "Q" })).rejects.toThrow(/committed.*Do not run the query again/);
  });
});

describe("selection store", () => {
  it("round-trips the selection per connection and clears it", () => {
    const env = { GRAPH_STATE_DIR: mkdtempSync(join(tmpdir(), "gx-")) };
    const a = createSelectionStore({ uri: "bolt://a" }, env);
    const b = createSelectionStore({ uri: "bolt://b" }, env);
    a.write("n1");
    expect(a.read()?.nodeId).toBe("n1");
    expect(b.read()).toBeUndefined();
    a.write(null);
    expect(a.read()).toBeUndefined();
  });
});

describe("view query store", () => {
  it("round-trips the query apart from the selection and clears it", () => {
    const env = { GRAPH_STATE_DIR: mkdtempSync(join(tmpdir(), "gx-")) };
    const queries = createViewQueryStore({ uri: "bolt://a" }, env);
    const selection = createSelectionStore({ uri: "bolt://a" }, env);
    queries.write({ answer_query: "RETURN 1" });
    expect(queries.read()?.query).toEqual({ answer_query: "RETURN 1" });
    expect(selection.read()).toBeUndefined();
    queries.write(null);
    expect(queries.read()).toBeUndefined();
  });
});

type Reply = unknown[][] | { keys: string[]; rows: unknown[][] };

function schemaRunner(reply: (cypher: string) => Reply) {
  const queries: string[] = [];
  const answer = async (cypher: string): Promise<RunResult> => {
    queries.push(cypher);
    const found = reply(cypher);
    return { ...(Array.isArray(found) ? { keys: [], rows: found } : found), truncated: false };
  };
  const runner: QueryRunner = {
    accessMode: "read",
    run: answer,
    runShow: answer,
    close: async () => {},
  };
  return { runner, queries };
}

const reading = (data: SchemaData) => ({ ...adapterFor("neo4j"), readSchema: async () => data });
const label = (name: string, properties: string[] = []) => ({
  label: name, count: 1, outgoing: [], properties: properties.map((p) => ({ name: p, types: ["STRING"] })),
});

describe("schema", () => {
  it("formats labels, properties and outgoing relationships", async () => {
    const data: SchemaData = {
      notes: [],
      labels: [
        {
          label: "Person", count: 2,
          properties: [{ name: "id", types: ["INTEGER NOT NULL"], mark: "unique" }],
          outgoing: [{ type: "OWNS", to: ["Device", "Phone"], count: 200, properties: [{ name: "since", types: ["DATE NOT NULL"] }] }],
        },
        { label: "Lonely", count: 5, properties: [], outgoing: [] },
      ],
    };
    const { runner } = schemaRunner((q) =>
      q.includes("(n:`Person`)") ? [[{ id: 1 }]] : q.includes("[r:`OWNS`]") ? [[{ since: "2026-01-01" }]] : []);
    const schema = await readSchema(runner, reading(data));
    expect(schema.labels.map((l) => l.label)).toEqual(["Lonely", "Person"]);
    expect(schema.labels[1]!.properties).toEqual(["id: INTEGER (unique), e.g. 1"]);
    expect(schema.labels[1]!.outgoing).toEqual(['-[:OWNS {since: DATE e.g. "2026-01-01"}]->(:Device|Phone) x200']);
  });

  it("lists all values of a property with few values", async () => {
    const rows = [..."ababab"].map((s, i) => [{ s, name: `n${i % 5}x${i}` }]);
    const { runner } = schemaRunner((q) => (q.includes("(n:`A`)") ? rows : []));
    const schema = await readSchema(runner, reading({ notes: [], labels: [label("A", ["name", "s"])] }));
    expect(schema.labels[0]!.properties).toEqual([
      'name: STRING, e.g. "n0x0", "n1x1", "n2x2"',
      's: STRING, values seen: "a", "b"',
    ]);
  });

  it("escapes backticks in names", async () => {
    const { runner, queries } = schemaRunner(() => []);
    await readSchema(runner, reading({ notes: [], labels: [label("a`b c")] }));
    expect(queries.some((q) => q.includes("(n:`a``b c`)"))).toBe(true);
  });

  it("falls back to the sample without valueType", async () => {
    const { runner } = schemaRunner((q) => {
      if (q.includes("valueType")) throw new Error("Unknown function valueType");
      return q.includes("RETURN labels(n), properties(n)") ? [[["A"], { x: neo4j.int(1) }]] : [];
    });
    const schema = await readSchema(runner, adapterFor("arcadedb"));
    expect(schema.labels[0]!.properties[0]).toMatch(/^x: INTEGER/);
    expect(schema.notes[0]).toContain("may be incomplete");
  });

  it("quotes names that Cypher cannot take as they are", async () => {
    const data: SchemaData = {
      notes: [],
      labels: [{
        label: "My Label", count: 1,
        properties: [{ name: "my prop", types: ["STRING"] }, { name: "å_1", types: ["STRING"] }],
        outgoing: [{ type: "my-type", to: ["A`b"], count: 1, properties: [{ name: "1st", types: ["STRING"] }] }],
      }],
    };
    const [entry] = (await readSchema(schemaRunner(() => []).runner, reading(data))).labels;
    expect(entry!.label).toBe("`My Label`");
    expect(entry!.properties).toEqual(["å_1: STRING", "`my prop`: STRING"]);
    expect(entry!.outgoing).toEqual(["-[:`my-type` {`1st`: STRING}]->(:`A``b`) x1"]);
  });

  it("uses the sample when the full reads take too long", async () => {
    vi.useFakeTimers();
    try {
      const { runner } = schemaRunner(() => []);
      const run = runner.run;
      runner.run = (cypher, ...rest) => (cypher.includes("valueType") || cypher.includes("count(*)") ? new Promise(() => {}) : run(cypher, ...rest));
      const reading = adapterFor("arcadedb").readSchema(runner);
      await vi.advanceTimersByTimeAsync(20_000);
      expect((await reading).notes[0]).toContain("may be incomplete");
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops reading examples when they take too long, and says so", async () => {
    vi.useFakeTimers();
    try {
      const { runner, queries } = schemaRunner((q) => {
        if (q.includes("properties(n)")) vi.advanceTimersByTime(11_000);
        return [];
      });
      const schema = await readSchema(runner, reading({ notes: [], labels: [label("A"), label("B")] }));
      expect(schema.labels).toHaveLength(2);
      expect(queries.filter((q) => q.includes("properties(n)"))).toHaveLength(1);
      expect(schema.notes).toEqual(["Some example values are missing: reading them took too long."]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("describes an empty database", async () => {
    const schema = await readSchema(schemaRunner(() => []).runner, adapterFor("arcadedb"));
    expect(schema.labels).toEqual([]);
    expect(schema.notes).toEqual([]);
  });

  it("fails once on an unreachable database", async () => {
    const { runner, queries } = schemaRunner(() => { throw new Error("unreachable"); });
    await expect(readSchema(runner, adapterFor("arcadedb"))).rejects.toThrow("unreachable");
    expect(queries).toHaveLength(1);
  });
});

describe("indexes", () => {
  const generic = (q: string): unknown[][] =>
    q.endsWith("RETURN label, count(*) AS count") ? [["Person", 2]]
      : q.includes("RETURN label, key") ? ["id", "name", "x"].map((key) => ["Person", key, ["STRING"]]) : [];
  const table = (keys: string[], ...rows: unknown[][]) => ({ keys, rows });
  const shown: Record<string, Record<string, Reply>> = {
    arcadedb: {
      "SHOW INDEXES": table(["entityType", "labelsOrTypes", "properties"],
        ["NODE", ["Person"], ["name"]], ["NODE", ["Person"], ["id"]], ["NODE", ["Person"], ["x", "name"]], ["NODE", null, null]),
      "SHOW CONSTRAINTS": table(["type", "entityType", "labelsOrTypes", "properties"], ["UNIQUENESS", "NODE", ["Person"], ["id"]]),
    },
    memgraph: {
      "SHOW INDEX INFO": table(["index type", "label", "property"],
        ["label+property", "Person", ["name"]], ["label+property", "Person", "id"], ["label+property", "Person", ["x", "name"]], ["label", "Person", null]),
      "SHOW CONSTRAINT INFO": table(["constraint type", "label", "properties"], ["unique", "Person", ["id"]]),
    },
  };

  it.each(Object.keys(shown))("marks indexed and unique properties (%s)", async (name) => {
    const { runner } = schemaRunner((q) => shown[name]![q] ?? generic(q));
    const data = await adapterFor(name).readSchema(runner);
    expect(data.labels[0]!.properties.map((p) => [p.name, p.mark])).toEqual([["id", "unique"], ["name", "indexed"], ["x", undefined]]);
  });

  it("keeps the schema when indexes cannot be read", async () => {
    const { runner } = schemaRunner((q) => {
      if (q.startsWith("SHOW")) throw new Error("not allowed");
      return generic(q);
    });
    const data = await adapterFor("arcadedb").readSchema(runner);
    expect(data.labels[0]!.properties).toHaveLength(3);
    expect(data.notes).toEqual(["Indexes and constraints could not be read."]);
  });
});

describe("neo4j schema", () => {
  const value = {
    Person: {
      type: "node", count: neo4j.int(2),
      properties: { id: { type: "INTEGER", unique: true, indexed: true } },
      relationships: {
        OWNS: { direction: "out", count: neo4j.int(1), labels: ["Phone", "Device"], properties: { since: { type: "DATE" } } },
        LIKES: { direction: "in", count: neo4j.int(1), labels: ["Person"], properties: {} },
      },
    },
    OWNS: { type: "relationship", count: neo4j.int(1), properties: {} },
    PING: { type: "relationship", count: neo4j.int(1), properties: {} },
  };

  it("reads APOC's schema", async () => {
    const { runner } = schemaRunner((q) => q === "SHOW CONSTRAINTS"
      ? { keys: ["type", "entityType", "labelsOrTypes", "properties"], rows: [["UNIQUENESS", "NODE", ["Person"], ["id"]]] }
      : q.startsWith("SHOW") ? [] : [[value]]);
    const data = await adapterFor("neo4j").readSchema(runner);
    expect(data.labels).toEqual([{
      label: "Person", count: 2,
      properties: [{ name: "id", types: ["INTEGER"], mark: "unique" }],
      outgoing: [{ type: "OWNS", to: ["Device", "Phone"], count: 1, properties: [{ name: "since", types: ["DATE"] }] }],
    }]);
    expect(data.notes).toEqual(["Relationship types only from nodes without labels: PING"]);
  });

  it("does not mark a property that is only part of a composite index", async () => {
    const composite = { A: { type: "node", count: 1, properties: { y: { type: "INTEGER", indexed: true } } } };
    const { runner } = schemaRunner((q) => q === "SHOW INDEXES"
      ? { keys: ["entityType", "labelsOrTypes", "properties"], rows: [["NODE", ["A"], ["x", "y"]]] }
      : q.startsWith("SHOW") ? [] : [[composite]]);
    const data = await adapterFor("neo4j").readSchema(runner);
    expect(data.labels[0]!.properties[0]!.mark).toBeUndefined();
  });

  it("uses the generic queries without APOC", async () => {
    const { runner, queries } = schemaRunner((q) => {
      if (q.includes("apoc.")) throw new Error("no such procedure");
      return [];
    });
    expect((await adapterFor("neo4j").readSchema(runner)).notes).toEqual([]);
    expect(queries.some((q) => q.includes("valueType"))).toBe(true);
  });
});
