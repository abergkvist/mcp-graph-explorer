# Report How Much of a Result Was Cut Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Model and view learn how many nodes, relationships and rows were shown out of how many, early enough to ask a better question.

**Architecture:** `applyLimits` records the counts in `meta.cut`; the fetching code records there that the database had more to give. One shared function turns the counts into words for the server and the view.

**Tech Stack:** TypeScript (Node >= 22), React, vitest, pnpm workspace.

**Spec:** `docs/superpowers/specs/2026-11-30-cut-counts-design.md`

## Global Constraints

- Branch `feat/cut-counts`, from `main` (already created). PR #21 is separate; do not build on it.
- Code, comments and docs in English. Only necessary tests.
- The limits are unchanged; no extra database queries; no automatic `LIMIT`.
- Numbers in texts use `toLocaleString("en-US")` (`1,000`).
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Verify with `pnpm test`, `pnpm typecheck`, and `pnpm test:integration` (databases from `docker/compose.yaml`).

## Review Focus

1. A write in write mode with a cut answer: the model is never told to narrow and rerun it (test in Task 2).
2. A result stored by an older version (`truncated` set, no `meta.cut`) opened in the new view: the banner still says it is cut (Task 3).
3. More than 1,000 rows that all hold the same few nodes: no invented node total, only that more rows exist (Task 2).
4. Expanding a node with more relationships than are loaded: the banner still says something is missing (Task 3).
5. A single row or node larger than the limit: it is dropped, `shown: 0`, no crash and still within the limit (Task 1).

---

### Task 1: Counts and fitting

**Files:**
- Modify: `packages/normalizer/src/{types,graph}.ts`, `packages/server/src/{limits,query,neighbors}.ts`
- Test: `packages/server/test/unit.test.ts`

**Interfaces:**
- Produces, in `types.ts`:

```ts
export interface Count { shown: number; total: number }
/** What is missing from a result. */
export interface Cut {
  nodes?: Count; edges?: Count; rows?: Count;
  /** The database had more rows than were fetched, so totals are lower bounds. */
  moreRows?: true;
  /** Not all relationships were fetched. */
  moreEdges?: true;
}
// Meta gains: cut?: Cut
```

- Produces, in `graph.ts`: `cutText(cut: Cut | undefined): string | undefined` — the counted parts, joined with `, `, in the order nodes, relationships (`edges`), rows: `400 of at least 612 nodes, 90 of 120 relationships`. `at least` applies to nodes and rows with `moreRows`, to relationships with `moreRows` or `moreEdges`. `undefined` when there are no counts.

**Behavior:**

- A count is recorded only when `shown < total`; `total` is the number on entry to `applyLimits`. A result with nothing to report has no `cut`.
- `toGraph` in `query.ts` sets `moreRows` when the run was truncated. `autoConnect` sets only `moreEdges`, as does `neighborhood`. `mergeGraphs` keeps the flags of both and the counts of `base`.
- `meta.truncated` is filled as today.
- Fitting replaces the halving loop. After shortening values: the space left after the empty result (including a filled-in `cut`) is split between the graph (nodes and their relationships) and the table. A part smaller than half keeps everything and the other gets the rest; otherwise each gets half. In each part keep the longest prefix that fits its space (binary search).

- [ ] **Step 1: Write the failing tests** in `describe("limits and summary")`. `graph()` gets an optional fourth argument `text` that adds `props.text` to every node.

```ts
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
it("drops a row that cannot fit at all", () => {
  const r = applyLimits(graph(0, [], [[Array.from({ length: 100 }, () => "x".repeat(500))]]), { maxNodes: 10, maxEdges: 10, maxStructuredChars: 1000 });
  expect(r.meta.cut?.rows).toEqual({ shown: 0, total: 1 });
  expect(JSON.stringify(r).length).toBeLessThanOrEqual(1000);
});
```

Import `cutText` from `@mcp-graph-explorer/normalizer`.

- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm test:integration` — PASS.
- [ ] **Step 5: Commit** `feat: count what is cut from a result and keep as much as fits`

---

### Task 2: Tell the model

**Files:**
- Modify: `packages/server/src/{query,summary,server}.ts`
- Test: `packages/server/test/unit.test.ts`

**Interfaces:**
- Consumes: `meta.cut`, `cutText`, `applyLimits(graph, LIMITS)`.
- Produces: `queryData` output gains `note?: string`; `summarize(result: GraphResult, advice?: string): string`.

**`query_cypher`.** `note` is present when what the model gets has counts or `moreRows`. The view's answer is estimated with `applyLimits(graph, LIMITS)` on the same fetched graph. Two lines:

1. With counts: `You got ${cutText}.`, with `moreRows`: `You got ${cutText} (the query returned more than 1,000 rows).` Without counts: `You got the first 1,000 rows; the query returned more.`
2. View has counts: `show_result would show about ${cutText of the view}. Aggregate or filter to see the whole answer.` View has none but `moreRows`: `show_result would be limited to the first 1,000 rows too. Aggregate or filter to see the whole answer.` Otherwise: `show_result would show everything.`

After a write (`run.changes`) line 2 is replaced by `The write was committed. Do not run it again.`

Add to the tool description: `` `note` says when the answer is cut. ``

**`summarize`.** When `cut` has counts or `moreRows`:

- `Labels:` and `Relationship types:` become `Labels (of those shown):` and `Relationship types (of those shown):`.
- `(N more rows not shown)` counts from `cut.rows.total` when present, and says `at least N` with `moreRows`.
- A line `Cut: ${cutText} shown.` (`(the query returned more than 1,000 rows)` before the period with `moreRows`; without counts: `Cut: only the first 1,000 rows were read.`), followed by `advice` if given.

The `Truncated:` line stays. `show_result` passes `The view is already open: tell the user that it is partial, and do not call show_result again for this.` `get_view_query` passes nothing.

- [ ] **Step 1: Write the failing tests.** `fakeRunner` gets an optional third argument `truncated = false` used for its normal answer.
  - `tells query_cypher's caller what it got and what the view would show`: 300 distinct nodes, truncated → `note` contains `You got ` and `of at least 300 nodes (the query returned more than 1,000 rows)` and `show_result would show about` is absent, `show_result would be limited to the first 1,000 rows too` is present.
  - Same with 300 nodes, not truncated → `show_result would show everything.`
  - 600 distinct nodes → `show_result would show about 500 of 600 nodes.`
  - `does not invent a node total`: the same node in 3 rows, truncated → `note` starts `You got the first 1,000 rows` and has no ` of `+number+` nodes`.
  - `never suggests rerunning a write`: write mode, 300 nodes → `note` contains `Do not run it again` and not `Aggregate`.
  - `summarizes a cut`: `summarize(applyLimits(graph(600)), "ADVICE")` contains `Labels (of those shown):`, `Cut: 500 of 600 nodes shown.` and `ADVICE`.
- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm test:integration` — PASS.
- [ ] **Step 5: Commit** `feat: tell the model how much of a result was cut`

---

### Task 3: View banner and README

**Files:**
- Modify: `packages/view/src/{model.ts,App.tsx,demo.ts}`, `README.md` ("Limits")
- Test: `packages/view/test/model.test.ts`

**Interfaces:**
- Consumes: `meta.cut`, `cutText`.
- Produces: `cutNote(meta: GraphResult["meta"]): string | undefined` in `model.ts`.

**Behavior.** `cutNote` joins with ` · `:

- counts: `Large result: ${cutText} loaded`; else `moreRows`: `Large result: only the first rows were read`; else `moreEdges`: `Not all relationships were loaded`.
- `truncated` includes `properties`: `Long values are shortened`.
- If neither applies but `truncated` is not empty (a result from an older version): `Result truncated: nodes, rows`.

The banner in `App.tsx` shows `cutNote(result.meta)`. The `cut` demo gets `cut: { nodes: { shown: <its node count>, total: 612 }, moreRows: true }`. `parseResult` stays as it is.

README "Limits": `Cuts are reported to the model and shown in the view.` becomes `The model and the view are told how many of how many were loaded; above 1,000 rows the total is a lower bound.`

- [ ] **Step 1: Write the failing test**

```ts
it("says how much of a large result is loaded", () => {
  const meta = (extra: object) => ({ ...result({}).meta, ...extra });
  expect(cutNote(meta({}))).toBeUndefined();
  expect(cutNote(meta({ truncated: ["nodes"], cut: { nodes: { shown: 400, total: 612 }, moreRows: true } })))
    .toBe("Large result: 400 of at least 612 nodes loaded");
  expect(cutNote(meta({ truncated: ["edges"], cut: { moreEdges: true } }))).toBe("Not all relationships were loaded");
  expect(cutNote(meta({ truncated: ["nodes", "rows"] }))).toBe("Result truncated: nodes, rows");
});
```

- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm smoke` — PASS. Check the banner in the dev view (`pnpm --filter @mcp-graph-explorer/view dev`, the `cut` demo) if a browser is available; otherwise say that it was not checked visually.
- [ ] **Step 5: Commit** `feat: show in the view how much of a large result is loaded`
