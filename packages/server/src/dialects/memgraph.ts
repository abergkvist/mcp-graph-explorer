import driver from "neo4j-driver";
import type { QueryRunner } from "../runner.ts";
import { addMark, readGeneric, records } from "./generic.ts";
import type { DialectAdapter, Marks } from "./types.ts";

// Memgraph refuses these inside a transaction.
async function readMarks(runner: QueryRunner): Promise<Marks> {
  const marks: Marks = new Map();
  for (const row of records(await runner.runShow("SHOW INDEX INFO"))) {
    if (row["index type"] === "label+property") addMark(marks, row.label, row.property, "indexed");
  }
  for (const row of records(await runner.runShow("SHOW CONSTRAINT INFO"))) {
    if (row["constraint type"] === "unique") addMark(marks, row.label, row.properties, "unique");
  }
  return marks;
}

export const memgraph: DialectAdapter = {
  name: "memgraph",
  idExpr: (v) => `id(${v})`,
  toIdParam: (id) => (/^\d+$/.test(id) ? driver.int(id) : undefined),
  readSchema: (runner) => readGeneric(runner, { listsNames: false, readMarks }),
};
