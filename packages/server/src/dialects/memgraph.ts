import driver from "neo4j-driver";
import { readGeneric } from "./generic.ts";
import type { DialectAdapter } from "./types.ts";

export const memgraph: DialectAdapter = {
  name: "memgraph",
  idExpr: (v) => `id(${v})`,
  toIdParam: (id) => (/^\d+$/.test(id) ? driver.int(id) : undefined),
  readSchema: (runner) => readGeneric(runner, { listsNames: false }),
};
