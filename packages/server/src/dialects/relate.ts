// Embedded Relate. Not a value of GRAPH_DIALECT: it is chosen when no database is configured.
import { readGeneric, showMarks } from "./generic.ts";
import type { DialectAdapter } from "./types.ts";

export const relate: DialectAdapter = {
  name: "relate",
  idExpr: (v) => `elementId(${v})`,
  toIdParam: (id) => id || undefined,
  readSchema: (runner) => readGeneric(runner, { listsNames: true, readMarks: showMarks }),
};
