# Relate spike notes

What [Relate](https://github.com/relatedb/relate) can do for mcp-graph-explorer. Tested 30 November
2026 with `@relate/relate` 1.4.0 (Node 22.22, macOS arm64) and the example data in
`docker/seed.cypher`. Statements marked "docs" come from Relate's documentation and were not tested.

## Verdict

Relate works for this project when run **embedded** with a **single-file store** opened
**read-only**. The server's schema reading, queries, `show_result`, expanding and selection ran
against it. It is not a drop-in: it needs its own query runner that converts values, because the
embedded API is not Bolt.

## How to run it from Node

| Way | Package or command | Status |
|---|---|---|
| Embedded | `@relate/relate` (native library through koffi) | Tested, recommended |
| WebAssembly | `@relate/relate-wasm` | Not tested; docs: no file system access, so it cannot open our store |
| Bolt server | `relate serve` (separate CLI binary) | **Not tested** |

- The npm packages are published by Neo4j (maintainer `neo4j-organization`), Apache-2.0.
- The native library is a platform package (`@relate/relate-<platform>-<arch>`), about 25 MB
  unpacked. It installs with `--ignore-scripts`.
- Platforms published: macOS arm64 and x64, Linux arm64 and x64, Windows x64.

| Platform | Result |
|---|---|
| macOS arm64 | Works |
| Linux arm64, Debian 12 | Works |
| Linux x64, Debian 12 | **Fails to load: needs glibc 2.39** |
| Linux x64, Debian 13 (emulated) | Works |
| macOS x64, Windows x64 | Not tested |

So on Linux x64, Ubuntu 22.04 and Debian 12 are too old. The README must say so.

## Existing Bolt client and normalizer

The Bolt client is not used with embedded Relate. The normalizer works unchanged if the runner
first converts values to `neo4j-driver` classes. A prototype of that ran the server's functions
with the existing `neo4j` dialect.

| Relate value | Must become |
|---|---|
| Node, relationship: plain objects with `kind` | `Node`, `Relationship` |
| Path: plain array `[node, rel, node, ...]` | `Path` |
| `CypherPoint` | `Point` |
| `CypherDate`, `CypherDateTime`, `CypherTime`, `CypherLocalTime`, `CypherLocalDateTime`, `CypherDuration` | The matching temporal class (otherwise shown as an object of components) |
| Integer: `number`, or `bigint` beyond the safe range | Nothing to do |

- A user map can have the same keys as a node. Real entities carry a non-enumerable symbol,
  `Symbol(relate.decoded)`; test for that, not for the keys. It is internal to the package.
- A list `[node, rel, node]` cannot be told apart from a path.
- Parameters take plain JavaScript values. `toDriverParams` must not be applied.
- Element ids look like `4:rl-id:n0` and `5:rl-id:r30`.

## Cypher

| Feature | Result |
|---|---|
| `CREATE`, `MERGE`, `SET`, `DETACH DELETE`, `UNWIND`, `CALL (n) {}` | Works |
| `docker/seed.cypher` | Loads unchanged, one statement per call |
| Several statements in one call | Syntax error; the seed command must split them |
| Range and point indexes, uniqueness constraints | Works |
| `SHOW INDEXES`, `SHOW CONSTRAINTS` | Works, same columns as the `neo4j` dialect reads |
| `db.labels()`, `db.relationshipTypes()`, `valueType()`, `elementId()` | Works |
| `shortestPath`, variable-length paths | Accepted and return paths |
| `point()`, `point.distance()` | Works |
| `LOAD CSV` | **Not available embedded**, neither files nor URLs |
| `apoc.meta.schema` | Not available. Some `apoc.*` procedures exist (35 procedures in all) |
| `SHOW INDEX INFO` (Memgraph) | Syntax error, not needed |

Seeding from data files therefore means reading them in Node and passing the rows as a parameter
(`UNWIND $rows AS row ...`, tested), not `LOAD CSV`.

## Read-only and write mode

- `Database.open(path, { readOnly: true })` is enforced by the engine. `CREATE`, `SET`, index and
  constraint changes, writes in subqueries and APOC writes were all rejected, and the file was
  byte for byte unchanged.
- It opens a file with mode 444 in a directory with mode 555 and creates no extra files.
- On a writable store, `begin()` and `rollback()` discard data and index changes, also with
  `queryAsync`. This covers the reads in write mode.
- `CALL {} IN TRANSACTIONS` is refused inside an explicit transaction.

## Store

| | |
|---|---|
| Format chosen | Single file, `.rl` |
| Size with the example data | 100 KB (124 KB after `checkpoint()`) |
| Reproducibility | Two builds from the same script were byte for byte identical |
| Portability | A file built on macOS arm64 opened on Linux arm64 and x64 |
| Locking | Several read-only processes can open it. A writer cannot while a reader has it |
| File mode | Created as 0600 |

- Docs: in-memory and directory stores also exist. A directory holds a write-ahead log, Parquet
  files and lock files. The whole graph must fit in memory.
- Docs: a newer engine migrates a store forward when it opens it for writing, and older engines
  then reject it. Pin the exact version of `@relate/relate`.

**Why a single file:** one reviewable artifact that can be committed and shipped in the npm
package, unchanged by reading. In memory would load the seed script at every start and leave
nothing to review.

### The train store (1 December 2026)

| | |
|---|---|
| Content | 35,900 nodes and 90,254 relationships |
| Size after `checkpoint()` | 22.4 MB |
| Reproducibility | Two builds were **not** byte for byte identical (with `checkpoint()`) |
| Open, read-only | 76 ms, process 181 MB |
| `get_schema` | 0.4 s, no sampling, process 240 MB |

## Limits to design around

- **Results are materialized in full**, with no streaming. Stopping after 1,000 rows saves
  nothing: 3 million rows took the process to 2 GB of memory. The statement timeout
  (`setStatementTimeout`) is the only bound found, and it works for `query` and `queryAsync`.
- `query` blocks the event loop; use `queryAsync`.
- **Connections cannot be closed**, and each stays in memory. After about 12,000 connections every
  query fails with `internal error` (found in review, 30 November 2026). Reuse them.
- The Node package has **no `close()`** (the C library has one, not exposed). A store stays open
  until the process ends.
- **Write mode does not work with more than one server process**, and some clients start several.
  While one process has a `.rl` file open for writing, no other process can open it, not even to
  read. A directory store lets another process read, but not write.
- Opening a missing file read-only, or a locked file, gives only `internal error`. The server
  needs its own message.

## Consequences for the next steps

1. A Relate runner implementing `QueryRunner`, with the value conversion above.
2. The `neo4j` dialect works as it is. It tries APOC twice before the generic queries, so a
   small `relate` dialect would be cleaner.
3. `@relate/relate` adds about 25 MB for every user, including those who use Bolt. Making it an
   optional dependency loaded on demand is worth considering.
4. The `.rl` file must be in the package's `files`, not only in the repository, for `npx` without
   configuration to show a graph. The data terms then apply to the npm package too.
5. The seed command splits statements itself and reads data files in Node.

## Not verified

- `relate serve` over Bolt, including whether `neo4j-driver` for JavaScript accepts its server
  identity. Docs: the Java and Python drivers need `--bolt-identity Neo4j/5.26.0`.
- macOS x64 and Windows.
- The view in an MCP client with Relate behind it.
