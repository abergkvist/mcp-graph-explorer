import type { Cut, GraphResult, Json, Truncation } from "@mcp-graph-explorer/normalizer";
import { LIMITS } from "./config.ts";

const MAX_STRING = 500;
const size = (value: unknown) => JSON.stringify(value).length;

const shorten = (value: Json): Json => {
  if (typeof value === "string") return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (Array.isArray(value)) return value.map(shorten);
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, shorten(v)]));
  return value;
};

/** The largest count up to `max` that `fits`, which holds for all smaller counts. */
function longest(max: number, fits: (count: number) => boolean): number {
  let low = 0;
  let high = max;
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle;
    else high = middle - 1;
  }
  return low;
}

/** Cuts a result down to what the host can load; meta.truncated and meta.cut record what is missing. */
export function applyLimits(
  result: GraphResult,
  limits: Pick<typeof LIMITS, "maxNodes" | "maxEdges" | "maxStructuredChars"> | { maxNodes: number; maxEdges: number; maxStructuredChars: number } = LIMITS,
): GraphResult {
  const truncated = new Set<Truncation>(result.meta.truncated);
  let { nodes, edges } = result;
  let rows = result.table.rows;

  const keepNodes = (count: number) => {
    nodes = nodes.slice(0, count);
    const ids = new Set(nodes.map((n) => n.id));
    edges = edges.filter((e) => ids.has(e.source) && ids.has(e.target));
    truncated.add("nodes");
  };
  if (nodes.length > limits.maxNodes) keepNodes(limits.maxNodes);
  if (edges.length > limits.maxEdges) {
    edges = edges.slice(0, limits.maxEdges);
    truncated.add("edges");
  }

  const totals = { nodes: result.nodes.length, edges: result.edges.length, rows: result.table.rows.length };
  const { nodes: _nodes, edges: _edges, rows: _rows, ...flags } = result.meta.cut ?? {};
  const build = (): GraphResult => {
    const shown = { nodes: nodes.length, edges: edges.length, rows: rows.length };
    const cut: Cut = { ...flags };
    for (const part of ["nodes", "edges", "rows"] as const) {
      if (shown[part] < totals[part]) cut[part] = { shown: shown[part], total: totals[part] };
    }
    const { cut: _before, ...meta } = result.meta;
    return {
      nodes,
      edges,
      table: { columns: result.table.columns, rows },
      meta: { ...meta, truncated: [...truncated], ...(Object.keys(cut).length ? { cut } : {}) },
    };
  };

  if (size(build()) > limits.maxStructuredChars) {
    const props = <T extends { props: Record<string, Json> }>(item: T) => ({ ...item, props: shorten(item.props) as Record<string, Json> });
    nodes = nodes.map(props);
    edges = edges.map(props);
    rows = rows.map((row) => row.map(shorten));
    truncated.add("properties");
  }
  if (size(build()) > limits.maxStructuredChars) fit();
  return build();

  /** Shares the space between graph and table, so that neither is emptied to spare the other. */
  function fit(): void {
    const full = (total: number) => ({ shown: total, total });
    // What the result takes without any content, with everything meta could come to hold.
    const overhead = size({
      ...build(),
      nodes: [],
      edges: [],
      table: { columns: result.table.columns, rows: [] },
      meta: {
        ...result.meta,
        truncated: ["rows", "nodes", "edges", "properties"],
        cut: { ...flags, nodes: full(totals.nodes), edges: full(totals.edges), rows: full(totals.rows) },
      },
    });
    const space = limits.maxStructuredChars - overhead;
    const graphSize = size(nodes) + size(edges);
    const tableSize = size(rows);
    const graphSpace = tableSize <= space / 2 ? space - tableSize : Math.min(graphSize, space / 2);
    const tableSpace = space - Math.min(graphSize, graphSpace);

    const nodeSize = size(nodes);
    if (graphSize > graphSpace && nodeSize <= graphSpace / 2) {
      // The relationships take the space: all nodes stay.
      edges = edges.slice(0, longest(edges.length, (count) => size(edges.slice(0, count)) <= graphSpace - nodeSize));
      truncated.add("edges");
    } else if (graphSize > graphSpace) {
      const all = nodes;
      const links = edges;
      const sizeOf = (count: number) => {
        const ids = new Set(all.slice(0, count).map((n) => n.id));
        return size(all.slice(0, count)) + size(links.filter((e) => ids.has(e.source) && ids.has(e.target)));
      };
      keepNodes(longest(all.length, (count) => sizeOf(count) <= graphSpace));
    }
    if (tableSize > tableSpace) {
      rows = rows.slice(0, longest(rows.length, (count) => size(rows.slice(0, count)) <= tableSpace));
      truncated.add("rows");
    }
  }
}
