import { resolve } from "node:path";
import type { Dialect } from "@mcp-graph-explorer/normalizer";
import { dialects } from "./dialects/index.ts";

export interface Config {
  uri: string;
  user: string;
  password: string;
  database?: string;
  dialect: Dialect;
  accessMode: "read" | "write";
  /** Path to a file describing what the graph means; see ontology.ts. */
  ontologyPath?: string;
  /** Set when Relate is used instead of a database over Bolt. No store means the bundled example. */
  relate?: { store?: string };
}

export const LIMITS = {
  maxRows: 1000,
  maxNodes: 500,
  maxEdges: 2000,
  timeoutMs: 30000,
  maxStructuredChars: 140000,
  maxTableRowsForModel: 50,
  maxNeighbors: 25,
  maxExpandEdges: 50,
  /** What query_cypher returns to the model. */
  query: { maxNodes: 100, maxEdges: 100, maxStructuredChars: 20_000 },
} as const;

function oneOf<T extends string>(name: string, value: string | undefined, allowed: readonly T[]): T {
  const chosen = value || allowed[0]!;
  if (!allowed.includes(chosen as T)) throw new Error(`${name} must be one of ${allowed.join(", ")}, got "${chosen}"`);
  return chosen as T;
}

// Explicit GRAPH_STORE opts into embedded Relate. Otherwise Bolt settings require GRAPH_URI.
const BOLT_SETTINGS = ["GRAPH_URI", "GRAPH_USER", "GRAPH_PASSWORD", "GRAPH_DATABASE", "GRAPH_DIALECT"] as const;

export function loadConfig(env: Record<string, string | undefined>): Config {
  const accessMode = oneOf("GRAPH_ACCESS_MODE", env.GRAPH_ACCESS_MODE, ["read", "write"]);
  // Resolved here so a wrong path fails at startup, on stderr, rather than on
  // the first tool call.
  const ontologyPath = env.GRAPH_ONTOLOGY ? resolve(env.GRAPH_ONTOLOGY) : undefined;
  const bolt = BOLT_SETTINGS.filter((name) => env[name]);
  if (env.GRAPH_STORE && bolt.length) {
    throw new Error(`GRAPH_STORE is for Relate and cannot be combined with ${bolt.join(", ")}. Remove one or the other.`);
  }
  if (env.GRAPH_STORE) {
    if (accessMode === "write") {
      throw new Error("Write mode is not supported with Relate. Remove GRAPH_ACCESS_MODE, or set GRAPH_URI to use a Bolt database.");
    }
    const store = resolve(env.GRAPH_STORE);
    return { relate: { store }, uri: `relate:${store}`, user: "", password: "", dialect: "relate", accessMode, ontologyPath };
  }
  if (!bolt.length) {
    throw new Error("No database connection configured. Set GRAPH_URI for Bolt or GRAPH_STORE for embedded Relate.");
  }
  if (!env.GRAPH_URI) {
    throw new Error("GRAPH_URI is required when Bolt connection settings are set.");
  }
  return {
    uri: env.GRAPH_URI,
    user: env.GRAPH_USER ?? "",
    password: env.GRAPH_PASSWORD ?? "",
    database: env.GRAPH_DATABASE || undefined,
    dialect: oneOf("GRAPH_DIALECT", env.GRAPH_DIALECT, Object.keys(dialects)),
    accessMode,
    ontologyPath,
  };
}
