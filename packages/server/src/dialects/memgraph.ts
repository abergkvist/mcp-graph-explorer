import driver from "neo4j-driver";
import { schemaQueries } from "./neo4j.ts";
import type { DialectAdapter } from "./types.ts";

export const memgraph: DialectAdapter = {
  name: "memgraph",
  idExpr: (v) => `id(${v})`,
  toIdParam: (id) => (/^\d+$/.test(id) ? driver.int(id) : undefined),
  schemaQueries,
};
