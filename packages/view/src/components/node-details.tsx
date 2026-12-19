import type { GraphNode } from "@mcp-graph-explorer/normalizer";
import { Badge } from "@/components/ui/badge";
import { nodeName, type Captions } from "../model.ts";
import { DetailsPanel } from "./details-panel.tsx";

interface Props {
  node: GraphNode;
  captions: Captions;
  /** Sets the property shown as caption for nodes with this node's label; undefined restores the default. */
  onCaption(label: string, property: string | undefined): void;
  busy?: boolean;
  error?: string;
  onClose(): void;
}

export function NodeDetails({ node, captions, onCaption, busy, error, onClose }: Props) {
  return (
    <DetailsPanel
      label="Selected node"
      title={nodeName(node, captions)}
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
      caption={node.labels[0] === undefined ? undefined : {
        label: node.labels[0],
        active: captions[node.labels[0]],
        pick: (key) => onCaption(node.labels[0]!, captions[node.labels[0]!] === key ? undefined : key),
      }}
      onClose={onClose}
    />
  );
}
