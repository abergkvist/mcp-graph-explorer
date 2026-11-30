import type { GraphNode } from "@mcp-graph-explorer/normalizer";
import { Badge } from "@/components/ui/badge";
import { nodeName } from "../model.ts";
import { DetailsPanel } from "./details-panel.tsx";

interface Props {
  node: GraphNode;
  busy?: boolean;
  error?: string;
  onClose(): void;
}

export function NodeDetails({ node, busy, error, onClose }: Props) {
  return (
    <DetailsPanel
      label="Selected node"
      title={nodeName(node)}
      badges={node.labels.map((label) => (
        <Badge key={label} variant="secondary">{label}</Badge>
      ))}
      notice={
        <>
          {busy && <p className="px-3 pb-2 text-xs text-muted-foreground">Expanding…</p>}
          {error && <p className="px-3 pb-2 text-xs text-destructive">{error}</p>}
          {node.placeholder && <p className="px-3 pb-2 text-sm text-muted-foreground">This node is not part of the result.</p>}
        </>
      }
      props={node.props}
      onClose={onClose}
    />
  );
}
