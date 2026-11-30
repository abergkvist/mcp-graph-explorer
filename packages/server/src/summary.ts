import { cutText, type GraphResult } from "@mcp-graph-explorer/normalizer";
import { LIMITS } from "./config.ts";

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

const counts = (names: string[]) => {
  const tally = new Map<string, number>();
  for (const name of names) tally.set(name, (tally.get(name) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1]).slice(0, 20).map(([name, n]) => `${name} ${n}`).join(", ");
};

/** The compact text the model gets instead of the graph. */
export function summarize(result: GraphResult, advice?: string): string {
  const { nodes, edges, table, meta } = result;
  const lines: string[] = [];
  const counted = cutText(meta.cut);
  const cut = counted || meta.cut?.moreRows;
  const ofShown = cut ? " (of those shown)" : "";

  if (nodes.length) {
    lines.push(`Graph: ${nodes.length} nodes, ${edges.length} relationships`);
    const labels = counts(nodes.flatMap((n) => n.labels));
    if (labels) lines.push(`Labels${ofShown}: ${labels}`);
    if (edges.length) lines.push(`Relationship types${ofShown}: ${counts(edges.map((e) => e.type))}`);

    const degree = new Map<string, number>();
    for (const edge of edges) for (const id of [edge.source, edge.target]) degree.set(id, (degree.get(id) ?? 0) + 1);
    const top = nodes
      .filter((n) => !n.placeholder)
      .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
      .slice(0, 5)
      .map((n) => {
        const name = n.props.name ?? n.props.title;
        return `- ${[n.labels.join(":"), name === undefined ? "" : clip(String(name), 80)].filter(Boolean).join(" ")} (${n.id})`;
      });
    if (top.length) lines.push("Most connected:", ...top);
  }
  if (table.rows.length) {
    lines.push(`Table: ${table.columns.join(", ")}`);
    lines.push(...table.rows.slice(0, LIMITS.maxTableRowsForModel).map((row) => clip(JSON.stringify(row), 500)));
    const total = meta.cut?.rows?.total ?? table.rows.length;
    const hidden = total - Math.min(table.rows.length, LIMITS.maxTableRowsForModel);
    if (hidden > 0) lines.push(`(${meta.cut?.moreRows ? "at least " : ""}${hidden} more rows not shown)`);
  }
  if (meta.truncated.length) lines.push(`Truncated: ${meta.truncated.join(", ")}`);
  if (cut) {
    const what = counted
      ? `${counted} shown${meta.cut?.moreRows ? " (the query returned more than 1,000 rows)" : ""}`
      : "only the first 1,000 rows were read";
    lines.push(`Cut: ${what}.`, ...(advice ? [advice] : []));
  }
  if (!nodes.length && !table.rows.length && !counted) lines.push("No results.");
  return lines.join("\n");
}
