export interface DialectAdapter {
  name: string;
  /** Cypher expression for the id of a node or relationship variable. */
  idExpr(variable: string): string;
  /** Converts a normalized string id to a query parameter; undefined if it cannot be an id. */
  toIdParam(id: string): unknown | undefined;
  schemaQueries: { nodes: string; relationships: string };
}
