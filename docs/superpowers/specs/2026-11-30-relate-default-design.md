# Relate as the default database (step 1)

Background and test results: [relate-notes.md](../../relate-notes.md).

## Intent

Someone who runs `npx -y mcp-graph-explorer` with no settings gets a graph at once, without Docker
or a database. This is for the Relate by Neo4j Hackathon (deadline 11 December 2026, 18:00 PST),
whose jury must be able to install and explore the project easily. Existing users of Neo4j,
Memgraph and ArcadeDB keep what they have.

## Goals

- With no connection settings, the server opens a bundled example graph in embedded
  [Relate](https://github.com/relatedb/relate).
- A user can point it at their own Relate store.
- All tools and the view work against Relate as they do against Neo4j.
- The README says which Relate mode was chosen and why (a hackathon requirement).

## Non-goals

- The generic `seed` command and the Caltrain data (step 2).
- Write mode with Relate.
- Relate over Bolt (`relate serve`).
- Setting GitHub topics and releasing the new version.

## Anti-goals

- An existing Bolt setup silently ending up on the example graph.
- A change in behaviour for Neo4j, Memgraph or ArcadeDB.

## Constraints

- `@relate/relate` 1.4.0 publishes native libraries for macOS and Linux (x64, arm64) and Windows
  (x64). Linux x64 needs glibc 2.39.
- The embedded API is not Bolt. It returns its own value types, materializes every result in full
  and has no public `close()`.
- A process that has a `.rl` file open for writing locks out all others. Claude Desktop runs two
  processes of this server (seen 30 November 2026).

## Approaches

**Connecting to Relate**

1. **Embedded (chosen).** A library inside our process. `npx` alone is enough.
2. `relate serve` over Bolt. Needs a separate program that is not on npm, which we would have to
   fetch, start and stop. Not tested.

**Handling Relate's values**

1. **Convert in the runner to `neo4j-driver` types (chosen).** Little new code; the normalizer and
   everything after it stay as they are.
2. A driver-neutral format in the normalizer. Cleaner if more embedded databases follow, but it
   changes code that every database goes through.

## Design

### Which database is used

Relate is used when none of `GRAPH_URI`, `GRAPH_USER`, `GRAPH_PASSWORD`, `GRAPH_DATABASE` and
`GRAPH_DIALECT` is set. An empty value counts as not set. Otherwise Bolt is used exactly as today,
including the default `bolt://localhost:7687`.

| Setting | With Relate |
|---|---|
| `GRAPH_STORE` | New. Path to a Relate store; default is the bundled example |
| `GRAPH_ACCESS_MODE` | `read` only |
| `GRAPH_STATE_DIR` | As today |

The server stops at startup with a message that says what to change when:

- `GRAPH_STORE` is set together with any of the five Bolt settings.
- `GRAPH_ACCESS_MODE=write` and Relate is selected.

One behaviour changes: someone who relies on the default address and sets none of the five now gets
the example graph. They set `GRAPH_URI`. The README and the release notes say so, and the version
becomes 0.2.0.

`server.json` must no longer declare defaults for `GRAPH_URI` and `GRAPH_DIALECT`: a client that
fills them in would turn Relate off. It also gets `GRAPH_STORE`.

### Runner

A second `QueryRunner` beside the Bolt one.

- `@relate/relate` is loaded only when Relate is selected. It is an optional dependency pinned to
  the exact version, and external in `build.mjs`.
- The store is opened read-only on the first query, once per process. The engine rejects writes.
- Queries run with `queryAsync` and the usual 30 second timeout, each on its own connection while it
  runs. Connections are reused, because they cannot be closed.
- Rows beyond the limit are dropped after the query and the result is marked as cut, as today.
- Parameters are passed as plain values, without `toDriverParams`.
- `write` is never honoured, and `runShow` is not supported.

### Values

A separate module converts Relate values to `neo4j-driver` types: nodes, relationships, paths,
points and the six temporal types. Integers pass as they are. Real nodes and relationships are
recognised by the package's `Symbol(relate.decoded)` marker, not by their keys, so a user map
cannot pose as a node. A test must fail if an upgrade of the package removes the marker.

### Dialect

A `relate` adapter, chosen automatically and not a value of `GRAPH_DIALECT`: ids with
`elementId()`, the schema with the generic queries, `db.labels()` and `db.relationshipTypes()`,
and index marks from `SHOW`.

### State files

The selected node and the last-run query are keyed by the connection. For Relate the key is the
absolute store path, or a fixed name for the bundled example, whose installed path changes between
versions.

### Errors

| Case | When | Message |
|---|---|---|
| Native library does not load | First query | Names the supported platforms and the glibc requirement, and says Bolt can be used instead |
| Store cannot be opened | First query | Names the path: missing, not a Relate store, or open for writing elsewhere |

Both reach the model as tool errors, so the user hears them in the chat.

### The example store

A script builds `data/rinf.rl` from `docker/seed.cypher`. The file is checked in, and the build
copies it into the package. Two builds of the same input were byte for byte identical. Step 2's
`seed` command replaces the script.

The RINF data is not covered by Apache-2.0. The README and `LICENSE` say so, now also for the copy
in the npm package.

### Documentation

README:

- Quick start with no database, with the configuration that has no `env`.
- Relate mode: a single file, opened read-only. It is one artifact that can be reviewed, committed
  and shipped, and reading does not change it. In memory would load the data at every start and
  leave nothing to review.
- Settings, supported platforms, and that write mode needs a Bolt database.
- Limits: a very large result is held in memory in full before it is cut.
- Security: with Relate the engine rejects writes, and `LOAD CSV` is not available.

The descriptions in `package.json` and `server.json` no longer say that everything goes over Bolt.

### Tests

Only what is needed:

- Unit: which database is selected, and the two startup errors.
- Unit: value conversion, including the marker.
- Unit: the runner against `data/rinf.rl`, including that a write is rejected.
- Smoke: the installed package, with no settings, answers a query from the example graph.

## Left to the builder

File names, the wording of messages, and how the store script splits statements.

## Later

The author wants to be able to adapt the graph later. Not part of this step. `GRAPH_STORE` already
allows another store; step 2's `seed` command builds one from your own files. Changing a graph from
the chat needs write mode, which means solving the locking between server processes.

## Done when

- `npx` with no settings shows the example graph in the view (checked by hand in Claude Desktop).
- The existing unit, integration and smoke tests pass.
- The README covers the points above.
