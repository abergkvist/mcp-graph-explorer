// Everything that talks to the MCP host.
import { useEffect, useMemo, useState } from "react";
import { App } from "@modelcontextprotocol/ext-apps";
import type { GraphResult, SchemaNames, ViewQuery } from "@mcp-graph-explorer/normalizer";
import { parseResult } from "./model.ts";
import type { Theme } from "./palette.ts";

export type ViewState =
  | { kind: "loading" }
  | { kind: "message"; text: string; error?: boolean }
  | { kind: "result"; result: GraphResult };

export interface Frame {
  theme: Theme;
  height: string;
  padding: string;
  canExpand: boolean;
  /** What the host reports about where the view sits, e.g. "inline · web · 640×480". */
  hostLabel: string;
}

export interface Host {
  state: ViewState;
  frame: Frame;
  openInPanel(): void;
  /** Tells the server which node is selected, so that the model can ask for it. */
  selectNode(id: string | null): void;
  /** Puts the view's state in the model's context, replacing what was there; undefined clears it. */
  shareContext(text: string | undefined): void;
  expandNode(id: string): Promise<GraphResult>;
  /** Runs a query the user edited; throws with the database's message. */
  runQuery(query: ViewQuery): Promise<GraphResult>;
  /** Back to Claude's query. */
  resetQuery(): void;
  setCaptions(captions: Record<string, string>): void;
  /** Labels, types and property names, for completing Cypher. */
  loadNames(): Promise<SchemaNames>;
}

const INLINE_HEIGHT = "480px";

function frameOf(app: App): Frame {
  const context = app.getHostContext();
  const fullscreen = context?.displayMode === "fullscreen";
  const size = context?.containerDimensions as { height?: number } | undefined;
  const inset = context?.safeAreaInsets;
  const dimensions = size as { width?: number; height?: number } | undefined;
  const hostLabel = [
    context?.displayMode ?? "unknown mode",
    context?.platform,
    dimensions?.width || dimensions?.height ? `${dimensions.width ?? "auto"}×${dimensions.height ?? "auto"}` : undefined,
  ].filter(Boolean).join(" · ");
  return {
    theme: context?.theme === "dark" ? "dark" : "light",
    height: fullscreen ? (size?.height ? `${size.height}px` : "100dvh") : INLINE_HEIGHT,
    padding: inset ? `${inset.top}px ${inset.right}px ${inset.bottom}px ${inset.left}px` : "0",
    canExpand: !fullscreen && Boolean(context?.availableDisplayModes?.includes("fullscreen")),
    hostLabel,
  };
}

const stateOf = (result: { isError?: boolean; content?: unknown; structuredContent?: unknown }): ViewState => {
  if (result.isError) {
    const text = (result.content as { text?: string }[] | undefined)?.[0]?.text;
    return { kind: "message", text: text ?? "The query failed", error: true };
  }
  const parsed = parseResult(result.structuredContent);
  return parsed ? { kind: "result", result: parsed } : { kind: "message", text: "This result can't be displayed" };
};

declare const __APP_VERSION__: string;

const initialFrame: Frame = { theme: "light", height: INLINE_HEIGHT, padding: "0", canExpand: false, hostLabel: "" };

export function useHost(): Host {
  const [state, setState] = useState<ViewState>({ kind: "loading" });
  const [frame, setFrame] = useState<Frame>(initialFrame);
  const [app, setApp] = useState<App>();

  useEffect(() => {
    // Vite dev server outside a host, or with ?demo=graph|table|value|empty: show example data.
    if (import.meta.env.DEV && (window.parent === window || new URLSearchParams(location.search).has("demo"))) {
      void import("./demo.ts").then(({ demo }) => {
        const query = new URLSearchParams(location.search);
        setFrame({ ...initialFrame, theme: query.get("theme") === "dark" ? "dark" : "light", height: "100dvh", canExpand: true });
        setState(stateOf({ structuredContent: demo(query.get("demo") ?? "graph") }));
      });
      return;
    }
    const host = new App({ name: "graph-explorer", version: __APP_VERSION__ }, { availableDisplayModes: ["inline", "fullscreen"] });
    // Handlers must be registered before connect().
    host.ontoolresult = (result) => setState(stateOf(result));
    host.ontoolcancelled = () => setState({ kind: "message", text: "Query cancelled" });
    host.onhostcontextchanged = () => setFrame(frameOf(host));
    host.onteardown = async () => ({});
    void host.connect().then(
      () => {
        setApp(host);
        setFrame(frameOf(host));
      },
      (error) => setState({ kind: "message", text: `Could not connect to the host: ${error}`, error: true }),
    );
  }, []);

  const actions = useMemo(() => {
    const fetchResult = async (name: string, args: Record<string, unknown>, failure: string) => {
      if (!app) throw new Error("Not connected to a host");
      const next = stateOf(await app.callServerTool({ name, arguments: args }));
      if (next.kind === "result") return next.result;
      throw new Error(next.kind === "message" ? next.text : failure);
    };
    return {
      openInPanel: () => void app?.requestDisplayMode({ mode: "fullscreen" }),
      selectNode: (id: string | null) =>
        void app?.callServerTool({ name: "select_node", arguments: { nodeId: id } }).catch(console.error),
      shareContext: (text: string | undefined) => {
        if (!app?.getHostCapabilities()?.updateModelContext) return;
        // Success does not mean the model sees it (see README), so the server's tools remain.
        void app.updateModelContext({ content: text ? [{ type: "text", text }] : [] }).catch(console.error);
      },
      expandNode: (id: string) => fetchResult("expand_node", { nodeId: id }, "Could not expand the node"),
      runQuery: (query: ViewQuery) => fetchResult("run_view_query", { ...query }, "The query failed"),
      setCaptions: (captions: Record<string, string>) =>
        void app?.callServerTool({ name: "set_captions", arguments: { captions } }).catch(console.error),
      loadNames: async () => {
        if (!app) throw new Error("Not connected to a host");
        const result = await app.callServerTool({ name: "get_names", arguments: {} });
        if (result.isError || !result.structuredContent) throw new Error("Could not read the names");
        return result.structuredContent as unknown as SchemaNames;
      },
      resetQuery: () => void app?.callServerTool({ name: "reset_view_query", arguments: {} }).catch(console.error),
    };
  }, [app]);
  return { state, frame, ...actions };
}
