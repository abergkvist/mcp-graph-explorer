import { readFileSync, statSync } from "node:fs";

/**
 * The authored meaning of a graph, as a file the graph's owner maintains.
 *
 * get_schema introspects: labels, counts, property types, the endpoints each
 * relationship was observed to connect. It is structurally incapable of saying
 * what any of that MEANS, because meaning is not in the data. Two relationship
 * types with identical endpoints are indistinguishable to it, and choosing
 * between them by shape picks the wrong one.
 *
 * This reads whatever file GRAPH_ONTOLOGY points at and hands it over. It
 * deliberately does not parse or understand any ontology format: a published
 * ontology-graph-spec document, a hand-written note, or anything in between is
 * equally valid, and keeping format knowledge out of here means no new
 * dependency and no opinion about how a graph should be documented.
 */

/** Big enough for a real ontology, small enough not to swamp a context window. */
const MAX_BYTES = 256 * 1024;

export interface OntologyFile {
  path: string;
  bytes: number;
  modified: string;
  /** Set when the file parsed as JSON, so a caller knows it is structured. */
  format: "json" | "text";
  text: string;
}

export function readOntology(path: string): OntologyFile {
  const stat = statSync(path);
  if (!stat.isFile()) throw new Error(`GRAPH_ONTOLOGY is not a file: ${path}`);
  if (stat.size > MAX_BYTES) {
    throw new Error(
      `GRAPH_ONTOLOGY is ${stat.size} bytes, over the ${MAX_BYTES} limit. ` +
        "Point it at a brief rather than a whole specification: what a query writer needs is " +
        "what the labels and relationship types mean, not every mapping decision behind them.",
    );
  }
  const text = readFileSync(path, "utf8");
  let format: "json" | "text" = "text";
  try {
    JSON.parse(text);
    format = "json";
  } catch {
    // Not JSON, which is fine: it is served as text either way.
  }
  return {
    path,
    bytes: stat.size,
    modified: stat.mtime.toISOString(),
    format,
    text,
  };
}
