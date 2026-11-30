# Complete Schema and One File per Dialect Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `get_schema` describes the whole database, and each dialect lives in its own readable file.

**Architecture:** Every dialect reads the database into one intermediate form (`SchemaData`); `schema.ts` adds example values and formats it. `neo4j` uses APOC with the generic queries as fallback, `memgraph` and `arcadedb` use the generic queries.

**Tech Stack:** TypeScript (Node >= 22), neo4j-driver 6, vitest, pnpm workspace, Docker Compose.

**Spec:** `docs/superpowers/specs/2026-11-30-schema-dialects-design.md`

## Global Constraints

- Branch `feat/schema-dialects` (already created).
- Code, comments and docs in English.
- Only necessary tests, nothing extra in the repo.
- `GRAPH_DIALECT` values: `neo4j` (default), `memgraph`, `arcadedb`.
- Auto-commit queries only for the fixed statements `SHOW INDEX INFO` and `SHOW CONSTRAINT INFO`; never for input from the model or the user.
- Examples: sample of 1,000 per label and per relationship type, clipped at 80 characters. At most 10 distinct values with on average two or more occurrences each: all, as `values seen: …`; otherwise up to three, as `e.g. …`.
- Full reads fall back to the first 10,000 nodes and 10,000 relationships.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Unit tests: `pnpm test`. Integration: `docker compose -f docker/compose.yaml up -d`, then `pnpm test:integration`. Always also `pnpm typecheck`.

## Review Focus

1. Label, type or property names with backticks or spaces: examples are still read, nothing breaks (test in Task 2).
2. A database without `valueType` (older Neo4j, other Bolt databases): still gets a schema, from the sample (Task 2).
3. An empty database: `labels: []`, no error (Task 2).
4. An unreachable database: one error after one attempt, not one per fallback (Task 2).
5. A label with the same relationship type both in and out (`(A)-[:T]->(B)`, `(C)-[:T]->(A)`): `A`'s `outgoing` lists only `B` (Task 4).

---

### Task 1: Dialect registry with `arcadedb`

**Files:**
- Create: `packages/server/src/dialects/{types,neo4j,memgraph,arcadedb,index}.ts`
- Delete: `packages/server/src/dialect.ts`
- Modify: `packages/server/src/{config,index,server,query,neighbors,schema}.ts` (imports), `packages/normalizer/src/types.ts:1`, `server.json:22`
- Test: `packages/server/test/unit.test.ts`, `server.int.test.ts` (imports; the `arcadedb` target uses `dialect: "arcadedb"`)

**Interfaces:**
- Produces:
  - `types.ts`: `DialectAdapter { name: string; idExpr(variable: string): string; toIdParam(id: string): unknown | undefined; schemaQueries: { nodes: string; relationships: string } }` (`schemaQueries` is removed in Task 2)
  - `index.ts`: `dialects: Record<string, DialectAdapter>` in the order `neo4j, memgraph, arcadedb`; `adapterFor(name: string): DialectAdapter`; re-exports `DialectAdapter`
  - `normalizer`: `export type Dialect = string`

- [ ] **Step 1: Extend the unit tests**

```ts
expect(adapterFor("arcadedb").name).toBe("arcadedb");
expect(adapterFor("arcadedb").idExpr("a")).toBe("elementId(a)");
expect(loadConfig({ GRAPH_DIALECT: "arcadedb" }).dialect).toBe("arcadedb");
expect(() => loadConfig({ GRAPH_DIALECT: "arango" })).toThrow(/neo4j, memgraph, arcadedb/);
```

- [ ] **Step 2:** `pnpm test` — FAIL (`arcadedb` is not an allowed value).
- [ ] **Step 3: Move the adapters into `dialects/`.** `arcadedb` spreads `neo4j` and overrides `name`. `config.ts` passes `Object.keys(dialects)` to `oneOf`. Nothing under `dialects/` may import a value from `config.ts` (import cycle). `server.json` gets `"choices": ["neo4j", "memgraph", "arcadedb"]`.
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm test:integration` — PASS.
- [ ] **Step 5: Commit** `refactor: one file per dialect, add arcadedb`

---

### Task 2: Complete schema from the generic queries

**Files:**
- Create: `packages/server/src/dialects/generic.ts`
- Rewrite: `packages/server/src/schema.ts`
- Modify: `packages/server/src/dialects/{types,neo4j,memgraph,arcadedb}.ts`, `packages/server/src/server.ts` (`get_schema`)
- Test: `packages/server/test/unit.test.ts`, `server.int.test.ts`

**Interfaces:**
- Consumes: `QueryRunner.run(cypher, params, maxRows)`, `toJson` from the normalizer.
- Produces, in `types.ts`:

```ts
export interface PropertyData { name: string; types: string[]; mark?: "unique" | "indexed" }
export interface OutgoingData { type: string; to: string[]; count: number; properties: PropertyData[] }
export interface LabelData { label: string | null; count: number; properties: PropertyData[]; outgoing: OutgoingData[] }
export interface SchemaData { labels: LabelData[]; notes: string[] }
// DialectAdapter: `schemaQueries` is replaced by
readSchema(runner: QueryRunner): Promise<SchemaData>;
```

- `generic.ts`: `readGeneric(runner: QueryRunner, options: { listsNames: boolean }): Promise<SchemaData>`. `listsNames` is `true` for `neo4j` and `arcadedb`, `false` for `memgraph`.
- `schema.ts`: `readSchema(runner, adapter): Promise<Schema>` with `Schema { dialect: string; labels: { label: string | null; count: number; properties: string[]; outgoing: string[] }[]; notes: string[] }`

**Behavior:**

`readSchema` first runs `RETURN 1` (so an unreachable database fails once), then `adapter.readSchema`, then the examples, then formats.

Full generic queries, run with `maxRows` 100,000 (add a note if one is truncated):

```cypher
MATCH (n) UNWIND CASE WHEN size(labels(n)) = 0 THEN [null] ELSE labels(n) END AS label
RETURN label, count(*) AS count
MATCH (n) UNWIND CASE WHEN size(labels(n)) = 0 THEN [null] ELSE labels(n) END AS label
UNWIND keys(n) AS key RETURN label, key, collect(DISTINCT valueType(n[key])) AS types
MATCH (a)-[r]->(b) RETURN labels(a) AS from, type(r) AS type, labels(b) AS to, count(*) AS count
MATCH ()-[r]->() UNWIND keys(r) AS key RETURN type(r) AS type, key, collect(DISTINCT valueType(r[key])) AS types
```

- The third query groups by whole label lists. Per source label and type: sum the counts, take the union of target labels, sorted.
- Relationship property types are per type, the same under every source label.

If any full query fails, use the sample instead. It must not use `valueType`; type names come from the driver values (`INTEGER`, `FLOAT`, `STRING`, `BOOLEAN`, `DATE`, `DATE_TIME`, `LOCAL_DATE_TIME`, `TIME`, `LOCAL_TIME`, `DURATION`, `POINT`, `LIST`, `MAP`):

```cypher
MATCH (n) WITH n LIMIT 10000 RETURN labels(n), properties(n)
MATCH (a)-[r]->(b) WITH a, r, b LIMIT 10000 RETURN labels(a), type(r), labels(b), properties(r)
```

Its note: `Based on the first 10,000 nodes and relationships: the schema may be incomplete and counts are of the sample.` With `listsNames`, also call `db.labels()` and `db.relationshipTypes()` and add `Labels not in the sample: A, B` and `Relationship types not in the sample: T` when there are any; if these calls fail, skip them. If the sample fails, let the error through.

Examples: ``MATCH (n:`L`) WITH n LIMIT 1000 RETURN properties(n)`` and ``MATCH ()-[r:`T`]->() WITH r LIMIT 1000 RETURN properties(r)``, backticks doubled; once per label and once per type. A failing example query is skipped. No examples for `label: null`.

Formatting:

- Labels by count, largest first, then by name. `properties` and `outgoing` keep a stable order by name and type.
- `NOT NULL` is removed everywhere in a type name (`LIST<STRING NOT NULL> NOT NULL` becomes `LIST<STRING>`); several types are joined with ` | `.
- Property: `name: TYPE`, then ` (unique)` or ` (indexed)`, then `, values seen: ` or `, e.g. ` (see Global Constraints) and the values as JSON, comma separated.
- Outgoing: `-[:T {p: TYPE e.g. "a"}]->(:A|B) x200`; no braces without properties; a target without labels is `()`.

`get_schema` description: ``Labels with node counts, property types and example values, indexes, and which labels each relationship connects, in the ${adapter.name} graph database. `notes` says if something may be missing. Call this before writing Cypher for an unfamiliar database.``

- [ ] **Step 1: Write the failing unit tests**

Add a `schemaRunner(reply: (cypher: string) => unknown[][])` helper: a `QueryRunner` that records every query and returns `{ keys: [], rows: reply(cypher), truncated: false }`; `reply` may throw.

- `formats labels, properties and outgoing relationships`: adapter stub whose `readSchema` returns `Person` (count 2, property `id` with types `["INTEGER NOT NULL"]`, mark `unique`; outgoing `OWNS` to `["Device", "Phone"]`, count 200, property `since: ["DATE NOT NULL"]`) and `Lonely` (count 5); examples reply `{ id: 1 }` and `{ since: "2026-01-01" }`. Expect labels in the order `Lonely, Person`, `properties` `["id: INTEGER (unique), e.g. 1"]`, `outgoing` `['-[:OWNS {since: DATE e.g. "2026-01-01"}]->(:Device|Phone) x200']`.
- `lists all values of a property with few values`: examples reply six rows alternating `{ s: "a" }`, `{ s: "b" }` give `values seen: "a", "b"`; five rows with five different values give `e.g.` with three.
- `escapes backticks in names`: label ``a`b c``; a recorded query contains ``(n:`a``b c`)``.
- `falls back to the sample without valueType`: reply throws for queries containing `valueType`, returns one node row `[["A"], { x: neo4j.int(1) }]` for the node sample. Expect `properties[0]` to start with `x: INTEGER` and `notes[0]` to contain `may be incomplete`.
- `describes an empty database`: all replies `[]`; `labels` equals `[]`, `notes` equals `[]`.
- `fails once on an unreachable database`: reply always throws; `readSchema` rejects and exactly one query was recorded.

- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement `generic.ts` and `schema.ts`**, and give all three dialects `readSchema` (`neo4j` calls `readGeneric` until Task 4).
- [ ] **Step 4:** `pnpm test && pnpm typecheck` — PASS.
- [ ] **Step 5: Replace the integration test `describes the schema`**

Setup, with `write.call("query_cypher", ...)`:

```cypher
UNWIND range(1, 10001) AS i CREATE (:SchemaProbe {id: i})
CREATE (:SchemaLate {at: date('2026-01-01')})-[:SCHEMA_REL {n: 1}]->(:SchemaProbe {id: 0})
CREATE ({schemaProbe: true})
```

Teardown: `DETACH DELETE` the `SchemaProbe` and `SchemaLate` nodes and the node with `schemaProbe`. Assert on the parsed `get_schema` text: labels include `Junction`, `Station`, `TrackSection`, `SchemaProbe`, `SchemaLate` and `null`; `SchemaLate` has count 1, a property starting `at: DATE`, and an `outgoing` entry starting `-[:SCHEMA_REL {n: INTEGER` and ending `->(:SchemaProbe) x1`; `notes` equals `[]`.

- [ ] **Step 6:** `pnpm test:integration` — PASS on all three databases.
- [ ] **Step 7: Commit** `feat: get_schema reads the whole database`

---

### Task 3: Index and unique marks

**Files:**
- Modify: `packages/server/src/runner.ts`, `packages/server/src/dialects/{generic,neo4j,memgraph,arcadedb}.ts`, `packages/server/test/read-mode.int.test.ts` (comment at line 28), `README.md` ("Read-only by default")
- Test: `packages/server/test/unit.test.ts` (also add `runShow` to the fake runners), `server.int.test.ts`

**Interfaces:**
- Produces:
  - `QueryRunner.runShow(statement: "SHOW INDEX INFO" | "SHOW CONSTRAINT INFO"): Promise<RunResult>` — auto-commit, READ session, same timeout backstop.
  - `types.ts`: `Marks = Map<string, "unique" | "indexed">`, key `JSON.stringify([label, property])`.
  - `readGeneric(runner, { listsNames, readMarks: (runner) => Promise<Marks> })`
  - `showMarks(runner): Promise<Marks>` in `generic.ts`, for `neo4j` and `arcadedb`: `SHOW INDEXES` and `SHOW CONSTRAINTS` through `run`.
  - `memgraph.ts`: its own `readMarks` through `runShow`.

**Behavior:**

- Only single-property node indexes and constraints.
- `neo4j`/`arcadedb`: rows have `entityType` (`NODE`), `labelsOrTypes`, `properties` (may be `null`); constraint `type` containing `UNIQUENESS` or `NODE_KEY` gives `unique`.
- `memgraph`: index rows `"index type"` = `label+property`, `label`, `property` (array, or string in older versions); constraint rows `"constraint type"` = `unique`, `label`, `properties`.
- `unique` wins over `indexed`.
- Failure to read them: no marks, note `Indexes and constraints could not be read.`

README, replacing "Memgraph ignores read mode for auto-commit queries. The server never uses them.":
`Memgraph ignores read mode for auto-commit queries. The server uses them only for two fixed statements, SHOW INDEX INFO and SHOW CONSTRAINT INFO, which Memgraph refuses inside a transaction.` (with the statements in code format). Update the test comment the same way.

- [ ] **Step 1: Write the failing tests.** Unit: `marks indexed and unique properties` — for `neo4j` and `memgraph`, feed rows in the shapes above (index on `Person.name` and `Person.id`, unique on `Person.id`, one composite index) and expect `name` marked `indexed`, `id` marked `unique`, nothing for the composite; and `keeps the schema when indexes cannot be read`. Integration: in the schema test, also create an index on `SchemaProbe(id)` with `driver.session().run` and expect a property starting `id: INTEGER (indexed)`:

| Database | Create | Drop |
|---|---|---|
| neo4j | `CREATE INDEX gx_probe IF NOT EXISTS FOR (n:SchemaProbe) ON (n.id)` | `DROP INDEX gx_probe IF EXISTS` |
| memgraph | `CREATE INDEX ON :SchemaProbe(id)` | `DROP INDEX ON :SchemaProbe(id)` |
| arcadedb | `CREATE INDEX FOR (n:SchemaProbe) ON (n.id)` | not verified; if Cypher cannot drop it, leave it (throwaway database) and make the create tolerate that it exists |

On Neo4j, wait with `CALL db.awaitIndexes()` after creating.

- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** `pnpm test && pnpm typecheck && pnpm test:integration` — PASS.
- [ ] **Step 5: Commit** `feat: mark indexed and unique properties in the schema`

---

### Task 4: APOC for Neo4j

**Files:**
- Modify: `packages/server/src/dialects/neo4j.ts`, `docker/compose.yaml` (`neo4j.environment`: `NEO4J_PLUGINS: '["apoc"]'`)
- Test: `packages/server/test/unit.test.ts`, `server.int.test.ts`

**Interfaces:**
- Consumes: `readGeneric`, `showMarks`, `SchemaData`.
- Produces: `neo4j.readSchema` — the only change visible outside the file.

**Behavior:**

Query: `CALL apoc.meta.schema($config) YIELD value RETURN value`.

1. `config = { sample: -1 }`.
2. If it fails, `config = {}`, with the note `Based on APOC's sampling: the schema may be incomplete.`
3. If that fails too, `readGeneric(runner, { listsNames: true, readMarks: showMarks })`. No error classification: a missing APOC and ArcadeDB's argument error both end here.

After step 2, add the "not in the sample" notes as in the generic sample path (export that helper from `generic.ts`).

Mapping `value` (driver integers need `toJson`): entries with `type: "node"` become labels (`count`, `properties[name] = { type, unique, indexed }`, `relationships[type] = { direction, count, labels, properties }`). Only `direction: "out"` becomes `outgoing`.

- [ ] **Step 1: Write the failing unit tests.** `reads APOC's schema`: one node entry with a unique property, an `out` and an `in` relationship, and one `relationship` entry; expect one label with only the `out` relationship and `mark: "unique"`. `uses the generic queries without APOC`: reply throws for `apoc.`; the generic queries are recorded and `notes` is `[]`.
- [ ] **Step 2:** `pnpm test` — FAIL.
- [ ] **Step 3: Implement.** Enable APOC and recreate the container: `docker compose -f docker/compose.yaml up -d neo4j`.
- [ ] **Step 4: Add integration tests.** For `neo4j`:
  - In the setup, add `CREATE (:SchemaOther)-[:SCHEMA_REL]->(a:SchemaMid)-[:SCHEMA_REL]->(:SchemaEnd)` (and delete these in the teardown). Expect `SchemaMid.outgoing` to end `->(:SchemaEnd) x1` and not to mention `SchemaOther`. This runs on all three databases.
  - `generic queries work on Neo4j`: call `readGeneric` directly with a runner for the `neo4j` target; expect the seed labels and `notes: []`.

  If APOC reports the `SchemaMid` case wrongly, stop and report it instead of loosening the test.
- [ ] **Step 5:** `pnpm test && pnpm typecheck && pnpm test:integration` — PASS.
- [ ] **Step 6: Commit** `feat: use APOC for the Neo4j schema when installed`

---

### Task 5: README

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Update the text**
  - Settings table: `GRAPH_DIALECT` is `neo4j`, `memgraph` or `arcadedb`. Replace the two sentences below the table: the dialect says how nodes are identified and how the schema is read; ArcadeDB users with `neo4j` should switch to `arcadedb`; with Neo4j, installing APOC is recommended.
  - ArcadeDB row under "Try it with example data": `"GRAPH_DIALECT": "arcadedb"`.
  - "What is sent to the model": `Schema example values` becomes `Schema example values (for properties with few values, up to 10 of them)`.
  - Tool table, `get_schema`: `Labels with counts, property types and examples, indexes, and what each relationship connects`.
  - Under development, a section `### Adding a dialect`: copy a file in `packages/server/src/dialects/`; set `name`, `idExpr`, `toIdParam` and `readSchema` (start from `readGeneric`); register it in `dialects/index.ts`; add the value to `choices` in `server.json`; run `pnpm build`.
- [ ] **Step 2: Verify.** `pnpm test && pnpm smoke` — PASS. `grep -n 'neo4j` or `memgraph' README.md` finds nothing outdated.
- [ ] **Step 3: Commit** `docs: describe the dialects and the schema`
