import { readGeneric, showMarks } from "./generic.ts";
import type { DialectAdapter } from "./types.ts";

export const neo4j: DialectAdapter = {
  name: "neo4j",
  idExpr: (v) => `elementId(${v})`,
  toIdParam: (id) => id || undefined,
  readSchema: (runner) => readGeneric(runner, { listsNames: true, readMarks: showMarks }),
};
