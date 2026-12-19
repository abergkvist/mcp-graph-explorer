import type { GraphEdge, GraphNode } from "@mcp-graph-explorer/normalizer";
import { Badge } from "@/components/ui/badge";
import { nodeName, type Captions } from "../model.ts";
import { DetailsPanel } from "./details-panel.tsx";

interface Props {
  edge: GraphEdge;
  source: GraphNode;
  target: GraphNode;
  captions: Captions;
  onClose(): void;
}

export function EdgeDetails({ edge, source, target, captions, onClose }: Props) {
  return (
    <DetailsPanel
      label="Selected relationship"
      title={`${nodeName(source, captions)} → ${nodeName(target, captions)}`}
      badges={<Badge variant="secondary">{edge.type}</Badge>}
      props={edge.props}
      onClose={onClose}
    />
  );
}
