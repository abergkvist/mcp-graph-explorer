import type { QueryRunner } from "../runner.ts";

export interface PropertyData { name: string; types: string[]; mark?: "unique" | "indexed" }
/** One relationship type leaving a label: every label it leads to, and how many there are. */
export interface OutgoingData { type: string; to: string[]; count: number; properties: PropertyData[] }
/** `label: null` stands for the nodes without labels. */
export interface LabelData { label: string | null; count: number; properties: PropertyData[]; outgoing: OutgoingData[] }
/** Marked node properties, keyed by JSON.stringify([label, property]). */
export type Marks = Map<string, "unique" | "indexed">;
/** What every dialect reads; schema.ts adds example values and turns it into text. */
export interface SchemaData { labels: LabelData[]; notes: string[] }

export interface DialectAdapter {
  name: string;
  /** Cypher expression for the id of a node or relationship variable. */
  idExpr(variable: string): string;
  /** Converts a normalized string id to a query parameter; undefined if it cannot be an id. */
  toIdParam(id: string): unknown | undefined;
  readSchema(runner: QueryRunner): Promise<SchemaData>;
}
