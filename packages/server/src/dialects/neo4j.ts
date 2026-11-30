import type { DialectAdapter } from "./types.ts";

// Portable Cypher, based on a sample so that large databases stay responsive.
export const schemaQueries = {
  nodes: "MATCH (n) WITH n LIMIT 10000 UNWIND labels(n) AS name RETURN name, properties(n) AS props",
  relationships: "MATCH ()-[r]->() WITH r LIMIT 10000 RETURN type(r) AS name, properties(r) AS props",
};

export const neo4j: DialectAdapter = {
  name: "neo4j",
  idExpr: (v) => `elementId(${v})`,
  toIdParam: (id) => id || undefined,
  schemaQueries,
};
