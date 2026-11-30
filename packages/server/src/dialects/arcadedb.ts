import { readGeneric, showMarks } from "./generic.ts";
import { neo4j } from "./neo4j.ts";
import type { DialectAdapter } from "./types.ts";

/** ArcadeDB identifies nodes as Neo4j does over BOLT, but has no APOC schema to speak of. */
export const arcadedb: DialectAdapter = {
  ...neo4j,
  name: "arcadedb",
  readSchema: (runner) => readGeneric(runner, { listsNames: true, readMarks: showMarks }),
};
