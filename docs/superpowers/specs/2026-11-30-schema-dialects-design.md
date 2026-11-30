# Complete schema and one file per dialect

## Intent

`get_schema` reads the first 10,000 nodes and relationships, so labels stored later are invisible to
the model (a test dataset lost 9 of 11 labels). The model then writes Cypher against a partial
schema. The server cannot know what database it will meet, so the schema has to be complete by
default, as good as each database allows, and easy to adapt for someone who clones the repository.

## Goals

- All labels and relationship types are listed.
- The schema says how many there are, property types, which labels each relationship connects, and
  which properties are indexed or unique. Example values stay.
- One visible file per dialect, with its Cypher in plain text.
- `arcadedb` becomes a `GRAPH_DIALECT` value.
- A short README section on adding a dialect.

**Non-goals:** showing "250 of N" for cut results (separate change), query limits and timeouts,
Cypher files loaded at runtime, detecting the database automatically.

## Approaches

| Approach | Trade-off |
|---|---|
| **One file per dialect (chosen)** | Easy to find and copy; adapting needs a clone and a build |
| Everything in `dialect.ts` | Fewer files, hard to read with several databases |
| `.cypher` files loaded at runtime | npm users could adapt, but results differ per database and need code anyway |

## Structure

```
packages/server/src/dialects/
  types.ts     what a dialect provides
  generic.ts   shared schema queries
  neo4j.ts     APOC, generic as fallback
  memgraph.ts  generic + SHOW INDEX INFO
  arcadedb.ts  generic + SHOW INDEXES
  index.ts     the registry
```

A dialect provides its name, how nodes are identified (`idExpr`, `toIdParam`, as today; `arcadedb`
uses the same as `neo4j`) and how the schema and indexes are read. All dialects return the same
shape. `config.ts` takes the allowed `GRAPH_DIALECT` values from the registry. `Dialect` in the
normalizer becomes `string`, since the normalizer only passes it through. `server.json` keeps its own
list of values, updated by hand.

## Output

```json
{
  "dialect": "neo4j",
  "labels": [
    {
      "label": "Person",
      "count": 15000,
      "properties": ["id: INTEGER (unique), e.g. 1, 2, 3", "name: STRING (indexed), e.g. \"p1\""],
      "outgoing": ["-[:OWNS {since: DATE e.g. \"2026-01-01\"}]->(:Device|Phone) x200"]
    }
  ],
  "notes": []
}
```

- Sorted by count, largest first. A node with several labels counts under each.
- `outgoing` has one entry per relationship type from that label: every target label, and the total.
- A property with several types lists all of them (`STRING | INTEGER`). The APOC path reports what
  APOC reports.
- `NOT NULL` is removed from type names.
- Nodes without labels get an entry with `"label": null`, if any exist, in the generic path.

## Where the data comes from

| Dialect | Schema | Indexes and unique |
|---|---|---|
| `neo4j` | `apoc.meta.schema({sample: -1})`; generic if APOC is missing | `SHOW INDEXES`, `SHOW CONSTRAINTS` (APOC also marks each property of a composite index) |
| `memgraph` | generic | `SHOW INDEX INFO`, `SHOW CONSTRAINT INFO` |
| `arcadedb` | generic | `SHOW INDEXES`, `SHOW CONSTRAINTS` |

Generic queries, which read the whole database:

```cypher
MATCH (n) UNWIND labels(n) AS label RETURN label, count(*) AS count
MATCH (n) UNWIND labels(n) AS label UNWIND keys(n) AS key
RETURN label, key, collect(DISTINCT valueType(n[key])) AS types
MATCH (a)-[r]->(b) RETURN labels(a) AS from, type(r) AS type, labels(b) AS to, count(*) AS count
MATCH ()-[r]->() UNWIND keys(r) AS key
RETURN type(r) AS type, key, collect(DISTINCT valueType(r[key])) AS types
```

**Example values** come from a sample per label and per relationship type
(``MATCH (n:`Person`) WITH n LIMIT 1000 RETURN properties(n)``, backticks in names doubled),
clipped at 80 characters. A rare property may have none.

- A property with few values (at most 10 distinct, each occurring twice or more on average) lists
  them all as `values seen: "a", "b"`, since they are what one filters on. The wording says that the
  list comes from a sample.
- Others show up to three distinct values as `e.g. "a", "b", "c"`, which is enough to show a format
  such as `dd/MM/yyyy`.

**Memgraph's index commands** are refused inside explicit transactions, which the runner always
uses. The runner gets a separate auto-commit method for them. Memgraph ignores read mode for
auto-commit queries, so it is only for fixed `SHOW` statements, never for input from the model or
the user.

## When something fails

- **A full read fails or takes more than 20 s in total:** use a sample instead (APOC's default sampling, or the generic
  queries over the first 10,000 nodes and relationships). `notes` says the schema may be incomplete,
  and that counts are of the sample.
- In that case, `neo4j` and `arcadedb` also call `db.labels()` and `db.relationshipTypes()` and name
  in `notes` what exists but is not in the sample. Memgraph has no such call.
- **Index commands fail** (for example missing rights): return the schema without index marks and
  say so in `notes`.
- **The sample fails too:** the tool returns the error, as today.

- **Example values take more than 10 s in total:** the rest are left out and `notes` says so.

Only indexes and constraints on a single node property are marked. Names that Cypher cannot take as
they are, such as ones with spaces, are written in backticks.

## Existing ArcadeDB users

With `GRAPH_DIALECT=neo4j`, the APOC call fails on ArcadeDB (it takes no arguments), so they get the
generic path. The README tells them to switch to `arcadedb`.

## Documentation and tests

- README (English): that more example values are sent to the model, `arcadedb` in the settings and examples, how to add a dialect, and APOC as
  recommended for Neo4j. `get_schema`'s description no longer says "based on a sample".
- `docker/compose.yaml` enables APOC for Neo4j so that path can be tested.
- Only necessary tests: the formatting of the output, and that `get_schema` works against each local
  database, including a label stored after the first 10,000 nodes.

## Checked so far

Run against temporary containers on 2026-11-30 (Neo4j 2026.10.2, Memgraph 3.14.0, ArcadeDB 26.10.2):

- APOC with `sample: -1` found a property and a relationship held by one node of 15,000; the default
  sampling missed both. It took 2.1 s at 2 million nodes.
- The generic queries gave correct results on Memgraph and ArcadeDB, in about 2.6 s and 7.3 s in
  total at 2 million nodes. On Neo4j they ran against the small seed data only.
- Memgraph's `schema.node_type_properties()` counted 1,000 of 15,000 nodes and missed the rare
  property, so it is not used.

Not checked: the user's hosted database, and index commands under restricted rights.
