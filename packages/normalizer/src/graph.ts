// Pure graph operations: no driver imports, so the view can use this in the browser.
import type { Cut, GraphEdge, GraphNode, GraphResult } from "./types.ts";

/** Adds placeholder nodes for missing edge endpoints and counts the edges that touch one. */
export function resolveEndpoints(nodes: GraphNode[], edges: GraphEdge[]): { nodes: GraphNode[]; danglingEdges: number } {
  const byId = new Map(nodes.map((node) => [node.id, node]));
  for (const edge of edges) {
    for (const id of [edge.source, edge.target]) {
      if (!byId.has(id)) byId.set(id, { id, labels: [], props: {}, placeholder: true });
    }
  }
  const danglingEdges = edges.filter((e) => byId.get(e.source)!.placeholder || byId.get(e.target)!.placeholder).length;
  return { nodes: [...byId.values()], danglingEdges };
}

/** The counted parts of a cut in words, e.g. "400 of at least 612 nodes"; undefined without counts. */
export function cutText(cut: Cut | undefined): string | undefined {
  const parts = ([
    ["nodes", cut?.nodes, cut?.moreRows],
    ["relationships", cut?.edges, cut?.moreRows || cut?.moreEdges],
    ["rows", cut?.rows, cut?.moreRows],
  ] as const).flatMap(([word, count, more]) =>
    count ? [`${count.shown.toLocaleString("en-US")} of ${more ? "at least " : ""}${count.total.toLocaleString("en-US")} ${word}`] : []);
  return parts.length ? parts.join(", ") : undefined;
}

/** Union of two results on id. Real nodes replace placeholders; the table comes from `base`. */
export function mergeGraphs(base: GraphResult, extra: GraphResult): GraphResult {
  const nodes = new Map<string, GraphNode>();
  for (const node of [...base.nodes, ...extra.nodes]) {
    const seen = nodes.get(node.id);
    if (!seen || (seen.placeholder && !node.placeholder)) nodes.set(node.id, node);
  }
  const edges = new Map([...extra.edges, ...base.edges].map((edge) => [edge.id, edge]));
  const resolved = resolveEndpoints([...nodes.values()], [...edges.values()]);
  // The counts describe the base result; what either one could not fetch is still missing.
  const cut: Cut = {
    ...base.meta.cut,
    ...(extra.meta.cut?.moreRows ? { moreRows: true } : {}),
    ...(extra.meta.cut?.moreEdges ? { moreEdges: true } : {}),
    ...(extra.meta.cut?.moreNeighbors ? { moreNeighbors: true } : {}),
  };
  return {
    nodes: resolved.nodes,
    edges: [...edges.values()],
    table: base.table,
    meta: {
      ...base.meta,
      dialect: base.meta.dialect,
      danglingEdges: resolved.danglingEdges,
      truncated: [...new Set([...base.meta.truncated, ...extra.meta.truncated])],
      autoConnectedEdges: base.meta.autoConnectedEdges + extra.meta.autoConnectedEdges,
      ...(Object.keys(cut).length ? { cut } : {}),
    },
  };
}
