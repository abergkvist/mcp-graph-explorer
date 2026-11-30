import { neo4j } from "./neo4j.ts";
import type { DialectAdapter } from "./types.ts";

/** ArcadeDB identifies nodes as Neo4j does over BOLT. */
export const arcadedb: DialectAdapter = { ...neo4j, name: "arcadedb" };
