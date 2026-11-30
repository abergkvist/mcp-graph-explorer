import { arcadedb } from "./arcadedb.ts";
import { memgraph } from "./memgraph.ts";
import { neo4j } from "./neo4j.ts";
import type { DialectAdapter } from "./types.ts";

export type * from "./types.ts";

/** The values of GRAPH_DIALECT. The first one is the default. */
export const dialects: Record<string, DialectAdapter> = { neo4j, memgraph, arcadedb };

export function adapterFor(name: string): DialectAdapter {
  const adapter = dialects[name];
  if (!adapter) throw new Error(`Unknown dialect "${name}"`);
  return adapter;
}
