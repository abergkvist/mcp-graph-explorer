import { arcadedb } from "./arcadedb.ts";
import { memgraph } from "./memgraph.ts";
import { neo4j } from "./neo4j.ts";
import { relate } from "./relate.ts";
import type { DialectAdapter } from "./types.ts";

export type * from "./types.ts";

/** The values of GRAPH_DIALECT. The first one is the default. */
export const relatedb: DialectAdapter = { ...neo4j, name: "relatedb" };
export const dialects: Record<string, DialectAdapter> = { neo4j, memgraph, arcadedb, relatedb };

export function adapterFor(name: string): DialectAdapter {
  const adapter = name === relate.name ? relate : dialects[name];
  if (!adapter) throw new Error(`Unknown dialect "${name}"`);
  return adapter;
}
