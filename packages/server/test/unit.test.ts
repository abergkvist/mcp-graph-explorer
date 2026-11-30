import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import neo4j from "neo4j-driver";
import { describe, expect, it } from "vitest";
import { loadConfig } from "../src/config.ts";
import { adapterFor } from "../src/dialect.ts";
import { applyLimits } from "../src/limits.ts";
import { queryData, runCypher } from "../src/query.ts";
import { createSelectionStore } from "../src/selection.ts";
import { summarize } from "../src/summary.ts";
import { createViewQueryStore } from "../src/view-query.ts";
import { cutText, type GraphResult, type Json } from "@mcp-graph-explorer/normalizer";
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
  });
  it("is read-only unless write mode is chosen explicitly", () => {
    expect(loadConfig({}).accessMode).toBe("read");
    expect(loadConfig({ GRAPH_ACCESS_MODE: "write" }).accessMode).toBe("write");
    expect(() => loadConfig({ GRAPH_ACCESS_MODE: "rw" })).toThrow(/GRAPH_ACCESS_MODE/);
    expect(() => loadConfig({ GRAPH_DIALECT: "arango" })).toThrow(/GRAPH_DIALECT/);
  });
});

function graph(count: number, links: [string, string][] = [], rows: Json[][] = [], text?: string): GraphResult {
  return {
    nodes: Array.from({ length: count }, (_, i) => ({ id: `n${i}`, labels: ["Station"], props: { name: `S${i}`, ...(text ? { text } : {}) } })),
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
  it("counts what was cut", () => {
    const r = applyLimits(graph(3, [["n0", "n1"], ["n1", "n2"]]), { maxNodes: 2, maxEdges: 10, maxStructuredChars: 1e6 });
    expect(r.meta.cut).toEqual({ nodes: { shown: 2, total: 3 }, edges: { shown: 1, total: 2 } });
    expect(applyLimits(graph(3)).meta.cut).toBeUndefined();
    expect(cutText({ ...r.meta.cut, moreRows: true })).toBe("2 of at least 3 nodes, 1 of at least 2 relationships");
  });
  it("keeps as many as fit, from both graph and table", () => {
    const only = applyLimits(graph(500, [], [], "x".repeat(400)));
    expect(only.nodes.length).toBeGreaterThan(250);
    expect(JSON.stringify(only).length).toBeLessThanOrEqual(140_000);
    const both = applyLimits(graph(500, [], Array.from({ length: 1000 }, () => ["y".repeat(400)]), "x".repeat(400)));
    expect(both.nodes.length).toBeGreaterThan(100);
    expect(both.table.rows.length).toBeGreaterThan(100);
    expect(JSON.stringify(both).length).toBeLessThanOrEqual(140_000);
  });
  it("keeps all nodes when relationships are what take the space", () => {
    const links = Array.from({ length: 2000 }, (_, i): [string, string] => [`n${i % 500}`, `n${(i + 1) % 500}`]);
    const dense = graph(500, links);
    dense.edges = dense.edges.map((e) => ({ ...e, props: { note: "x".repeat(150) } }));
    const r = applyLimits(dense);
    expect(r.nodes).toHaveLength(500);
    expect(r.edges.length).toBeGreaterThan(200);
    expect(r.meta.cut?.edges?.total).toBe(2000);
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(140_000);
  });
  it("drops a row that cannot fit at all", () => {
    const r = applyLimits(graph(0, [], [[Array.from({ length: 100 }, () => "x".repeat(500))]]), { maxNodes: 10, maxEdges: 10, maxStructuredChars: 1000 });
    expect(r.meta.cut?.rows).toEqual({ shown: 0, total: 1 });
    expect(JSON.stringify(r).length).toBeLessThanOrEqual(1000);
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

function fakeRunner(answer: unknown[][], accessMode: "read" | "write" = "read", truncated = false) {
  const calls: { cypher: string; write: boolean }[] = [];
  const runner: QueryRunner = {
    accessMode,
    async run(cypher, _params, _maxRows, write = false): Promise<RunResult> {
      calls.push({ cypher, write });
      if (cypher.includes("IN $ids")) return { keys: ["r"], rows: [[rel]], truncated: false };
      return { keys: ["a", "b"], rows: answer, truncated, changes: write ? { nodesCreated: 1 } : undefined };
    },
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

describe("telling the model about a cut", () => {
  const adapter = adapterFor("neo4j");
  const many = (count: number) => Array.from({ length: count }, (_, i) => [node(i + 1)]);
  const note = async (rows: unknown[][], truncated = false, mode: "read" | "write" = "read"): Promise<string> =>
    JSON.parse(await queryData(fakeRunner(rows, mode, truncated).runner, adapter, { query: "Q" })).note;

  it("says what query_cypher got and what the view would show", async () => {
    const capped = await note(many(300), true);
    expect(capped).toContain("You got ");
    expect(capped).toContain("of at least 300 nodes (the query returned more than 1,000 rows)");
    expect(capped).toContain("show_result would be limited to the first 1,000 rows too");
    expect(capped).not.toContain("show_result would show about");
    expect(await note(many(300))).toContain("show_result would show everything.");
    expect(await note(many(600))).toContain("show_result would show about 500 of 600 nodes.");
    expect(await note(many(3))).toBeUndefined();
  });
  it("does not invent a node total", async () => {
    const text = await note([[node(1)], [node(1)], [node(1)]], true);
    expect(text).toMatch(/^You got the first 1,000 rows/);
    expect(text).not.toMatch(/ of \d+ nodes/);
  });
  it("never suggests rerunning a write", async () => {
    const text = await note(many(300), false, "write");
    expect(text).toContain("Do not run it again");
    expect(text).not.toContain("Aggregate");
  });
  it("does not call a read in write mode a write", async () => {
    const fake = fakeRunner(many(300), "write");
    const runner: QueryRunner = { ...fake.runner, run: async (...args) => ({ ...await fake.runner.run(...args), changes: {} }) };
    const text: string = JSON.parse(await queryData(runner, adapter, { query: "Q" })).note;
    expect(text).toContain("show_result would show everything.");
    expect(text).not.toContain("committed");
  });
  it("does not call a result without room for anything empty", () => {
    const cut = applyLimits(graph(1, [], [], "x".repeat(500)), { maxNodes: 10, maxEdges: 10, maxStructuredChars: 400 });
    const text = summarize(cut);
    expect(text).toContain("Cut: 0 of 1 nodes shown.");
    expect(text).not.toContain("No results.");
  });
  it("summarizes a cut", () => {
    const text = summarize(applyLimits(graph(600)), "ADVICE");
    expect(text).toContain("Labels (of those shown):");
    expect(text).toContain("Cut: 500 of 600 nodes shown.");
    expect(text).toContain("ADVICE");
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
