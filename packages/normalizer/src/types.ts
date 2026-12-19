/** The name of a server dialect; only passed through here. */
export type Dialect = string;
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };
export interface GraphNode { id: string; labels: string[]; props: Record<string, Json>; placeholder?: true }
export interface GraphEdge { id: string; type: string; source: string; target: string; props: Record<string, Json> }
export interface Table { columns: string[]; rows: Json[][] }
export type Truncation = "rows" | "nodes" | "edges" | "properties";
export interface Count { shown: number; total: number }
/** What is missing from a result. */
export interface Cut {
  nodes?: Count; edges?: Count; rows?: Count;
  /** The database had more rows than were fetched, so totals are lower bounds. */
  moreRows?: true;
  /** Not all relationships were fetched. */
  moreEdges?: true;
  /** Not all relationships of an expanded node were fetched; says nothing about the query. */
  moreNeighbors?: true;
}
export interface Meta { danglingEdges: number; truncated: Truncation[]; autoConnectedEdges: number; dialect: Dialect;
  /** Present only when something is missing. */
  cut?: Cut;
  /** Present only after a committed write: what changed. */
  changes?: Record<string, number> }
/** The Cypher behind a shown result, as the view gets it and sends it back. */
export interface ViewQuery {
  answer_query: string;
  context_query?: string;
  params?: Record<string, unknown>;
  connect?: "auto" | boolean;
}
export interface GraphResult { nodes: GraphNode[]; edges: GraphEdge[]; table: Table; meta: Meta; query?: ViewQuery;
  /** Per label, the property shown as a node's caption; present only when the user has chosen some. */
  captions?: Record<string, string> }
/** The names in the database, for completing Cypher in the view's editor. */
export interface SchemaNames {
  labels: string[];
  relationshipTypes: string[];
  /** Property names per label; "" holds those of nodes without labels. */
  nodeProperties: Record<string, string[]>;
  /** Property names per relationship type. */
  relationshipProperties: Record<string, string[]>;
}
