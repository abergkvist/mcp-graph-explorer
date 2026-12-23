import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { z } from "zod";
import { LIMITS } from "./config.ts";
import type { DialectAdapter } from "./dialects/index.ts";
import type { CaptionStore } from "./captions.ts";
import { applyLimits } from "./limits.ts";
import { describeSelection, neighborhood } from "./neighbors.ts";
import { queryData, runCypher } from "./query.ts";
import type { QueryRunner } from "./runner.ts";
import { readNames, readSchema } from "./schema.ts";
import type { SelectionStore } from "./selection.ts";
import { summarize } from "./summary.ts";
import { type OntologyFile, readOntology } from "./ontology.ts";
import type { ViewQueryStore } from "./view-query.ts";

export interface ServerDeps {
  runner: QueryRunner;
  adapter: DialectAdapter;
  viewHtml: () => string;
  selection: SelectionStore;
  viewQuery: ViewQueryStore;
  captions: CaptionStore;
  /** What the graph means, when its owner has written it down. */
  ontology?: OntologyFile;
}

// Right from both src and dist.
const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8")) as { version: string };

const CONTRACT =
  "Visualization contract: return nodes, relationships or paths (RETURN p) instead of property projections; " +
  "put scalar values in their own columns. If answer_query returns no nodes (aggregates, projections), " +
  "also pass context_query returning the relevant subgraph.";

const text = (value: string) => [{ type: "text" as const, text: value }];

const cypherInput = z.object({
  answer_query: z.string().describe("Cypher that answers the question"),
  context_query: z.string().optional().describe("Read-only Cypher returning a subgraph to show next to the answer"),
  params: z.record(z.string(), z.unknown()).optional().describe("Query parameters used by both queries"),
  connect: z.union([z.literal("auto"), z.boolean()]).optional()
    .describe("Fetch relationships between the returned nodes. Default 'auto': only if the result has none."),
});

/** Database errors go back to the model as tool errors so it can fix the query. */
async function reportingErrors<T>(work: () => Promise<T>) {
  try {
    return await work();
  } catch (error) {
    return { isError: true, content: text(error instanceof Error ? error.message : String(error)) };
  }
}

export function createServer(
  { runner, adapter, viewHtml, selection, viewQuery, captions, ontology }: ServerDeps,
): McpServer {
  const server = new McpServer({ name: "graph-explorer", version }, {
    instructions:
      (ontology
        ? "Call get_ontology and get_schema before writing Cypher: get_schema gives the shape, get_ontology gives " +
          "what the shape means, and several relationship types in this graph cannot be told apart by shape alone. "
        : "") +
      "To answer from the database, explore and check with query_cypher, which shows nothing, " +
      "then call show_result exactly once with the final query.",
  });
  const writing = runner.accessMode === "write";
  /** What the user has chosen as captions travels with each result, so a new view starts with it. */
  const withCaptions = <T extends object>(result: T) => {
    const chosen = captions.read();
    return Object.keys(chosen).length ? { ...result, captions: chosen } : result;
  };
  const hash = createHash("sha256").update(viewHtml()).digest("hex").slice(0, 8);
  const viewUri = `ui://graph-explorer/view-${hash}.html`;

  server.registerTool("get_schema", {
    title: "Get graph schema",
    description:
      `Labels with node counts, property types and example values, indexes, and which labels each relationship ` +
      `connects, in the ${adapter.name} graph database. \`notes\` says if something may be missing. ` +
      "Call this before writing Cypher for an unfamiliar database. " +
      "This is introspected from the data: it reports the shape of the graph and cannot report what the shape " +
      (ontology
        ? "means. Call get_ontology as well - this graph has one, and it is the only thing that distinguishes "
          + "relationship types that connect the same labels."
        : "means."),
    annotations: { readOnlyHint: true },
  }, () => reportingErrors(async () => ({ content: text(JSON.stringify(await readSchema(runner, adapter))) })));

  // Only offered when the graph's owner has written one: a tool that answers
  // "nothing is documented" teaches the model to stop asking.
  if (ontology) {
    server.registerTool("get_ontology", {
      title: "Get what the graph means",
      description:
        "What this graph's labels, relationship types and properties MEAN, as published by whoever built it. " +
        "get_schema is introspected from the data and so can only report shape; two relationship types that " +
        "connect the same labels are identical to it, and choosing between them by shape picks the wrong one. " +
        "This is the authored half. Call it together with get_schema before writing Cypher, and read it again " +
        "before any query whose answer depends on which relationship type is the right one.",
      annotations: { readOnlyHint: true },
    }, () => reportingErrors(async () => {
      // Re-read: the owner may have republished it while the server was up, and
      // a stale answer here is worse than a slow one.
      const current = readOntology(ontology.path);
      return {
        content: text(JSON.stringify({
          source: current.path,
          modified: current.modified,
          format: current.format,
          ontology: current.format === "json" ? JSON.parse(current.text) : current.text,
        })),
      };
    }));
  }

  // No view: exploring must not draw anything.
  server.registerTool("query_cypher", {
    title: "Query graph",
    description:
      (writing
        ? "Run a Cypher query (WRITE MODE: it can change and delete data) and get the data back. "
        : "Run a read-only Cypher query and get the data back. ") +
      "Nothing is shown to the user. Use it for all exploring and checking. `note` says when the answer is cut. " +
      "When you have the answer, show it with show_result.",
    inputSchema: z.object({
      query: z.string().describe("Cypher to run"),
      params: z.record(z.string(), z.unknown()).optional().describe("Query parameters"),
    }),
    annotations: writing ? { readOnlyHint: false, destructiveHint: true } : { readOnlyHint: true },
  }, (input) => reportingErrors(async () => ({ content: text(await queryData(runner, adapter, input)) })));

  registerAppTool(server, "show_result", {
    title: "Show result",
    description:
      "Show the final answer to the user in the graph view. Call it exactly once for each question that is answered " +
      "from the database, also when the answer is a single value or a table. Every call opens a new view, so do not " +
      "use it to explore or to test a query: do that with query_cypher first. " + CONTRACT,
    inputSchema: cypherInput,
    annotations: { readOnlyHint: true },
    _meta: { ui: { resourceUri: viewUri } },
  }, (input) => reportingErrors(async () => {
    viewQuery.write(null); // a new answer replaces whatever the user ran before
    const result = await runCypher(runner, adapter, input);
    const advice = "The view is already open: tell the user that it is partial, and do not call show_result again for this.";
    return { content: text(summarize(result, advice)), structuredContent: withCaptions({ ...result, query: input }) };
  }));

  // For the view only: hidden from the model.
  const appOnly = { ui: { visibility: ["app" as const] } };

  registerAppTool(server, "select_node", {
    description: "Remember which node is selected in the graph view",
    inputSchema: z.object({ nodeId: z.string().nullable() }),
    _meta: appOnly,
  }, ({ nodeId }) => reportingErrors(async () => {
    selection.write(nodeId);
    return { content: text("ok") };
  }));

  registerAppTool(server, "set_captions", {
    description: "Remember which property the graph view shows as the caption of nodes with each label",
    inputSchema: z.object({ captions: z.record(z.string(), z.string()) }),
    _meta: appOnly,
  }, ({ captions: chosen }) => reportingErrors(async () => {
    captions.write(chosen);
    return { content: text("ok") };
  }));

  registerAppTool(server, "expand_node", {
    description: "Neighbors of a node, for the graph view",
    inputSchema: z.object({ nodeId: z.string() }),
    annotations: { readOnlyHint: true },
    _meta: appOnly,
  }, ({ nodeId }) => reportingErrors(async () => {
    const found = await neighborhood(runner, adapter, nodeId, LIMITS.maxExpandEdges);
    if (!found) return { isError: true, content: text("This node no longer exists in the database.") };
    return { content: text("ok"), structuredContent: { ...applyLimits(found) } };
  }));

  registerAppTool(server, "run_view_query", {
    description: "Run a query the user edited in the graph view",
    inputSchema: cypherInput,
    annotations: { readOnlyHint: true },
    _meta: appOnly,
  }, (input) => reportingErrors(async () => {
    const result = await runCypher(runner, adapter, input);
    viewQuery.write(input);
    return { content: text("ok"), structuredContent: withCaptions({ ...result, query: input }) };
  }));

  registerAppTool(server, "get_names", {
    description: "Labels, relationship types and property names, for completing Cypher in the graph view's editor",
    inputSchema: z.object({}),
    annotations: { readOnlyHint: true },
    _meta: appOnly,
  }, () => reportingErrors(async () => ({
    content: text("ok"),
    structuredContent: { ...(await readNames(runner, adapter)) },
  })));

  registerAppTool(server, "reset_view_query", {
    description: "Forget the query the user ran in the graph view",
    inputSchema: z.object({}),
    _meta: appOnly,
  }, () => reportingErrors(async () => {
    viewQuery.write(null);
    return { content: text("ok") };
  }));

  server.registerTool("get_view_query", {
    title: "Read the user's query",
    description:
      "Returns the Cypher the user last ran themselves in the graph view's editor, with a summary of its result. " +
      "Call this whenever the user refers to their own query or to what the panel shows now, since they may have changed it.",
    annotations: { readOnlyHint: true },
  }, () => reportingErrors(async () => {
    const saved = viewQuery.read();
    if (!saved) return { content: text("The user has not changed the query in the graph view.") };
    const about = {
      ...saved.query,
      ranAt: saved.ranAt,
      ageSeconds: Math.round((Date.now() - Date.parse(saved.ranAt)) / 1000),
    };
    // The query is worth knowing even if it no longer runs.
    const outcome = await runCypher(runner, adapter, saved.query).then(
      (result) => ({ summary: summarize(result, "The view shows only part of this result: tell the user that it is partial.") }),
      (error: unknown) => ({ error: error instanceof Error ? error.message : String(error) }),
    );
    return { content: text(JSON.stringify({ ...about, ...outcome })) };
  }));

  server.registerTool("get_selection", {
    title: "Read selected node",
    description:
      "Returns the node the user last clicked in the graph view, with its properties and neighbors. Call this whenever " +
      "the user refers to something in the graph without naming it, e.g. \"this\", \"that station\", \"here\", " +
      "\"the selected node\", \"den här\", \"härifrån\", \"den markerade\".",
    annotations: { readOnlyHint: true },
  }, () => reportingErrors(async () => ({ content: text(await describeSelection(runner, adapter, selection.read())) })));

  const read = (uri: URL) => ({
    contents: [{
      uri: uri.href,
      mimeType: RESOURCE_MIME_TYPE,
      text: viewHtml(),
      _meta: { ui: { preferredDisplayMode: "fullscreen" } }, // Claude extension; other hosts ignore it
    }],
  });
  registerAppResource(server, "Graph view", viewUri, { mimeType: RESOURCE_MIME_TYPE }, read);
  // Old chats may ask for the address of an earlier build; give them the current view.
  server.registerResource(
    "Graph view (any build)",
    new ResourceTemplate("ui://graph-explorer/view-{hash}.html", { list: undefined }),
    { mimeType: RESOURCE_MIME_TYPE },
    read,
  );

  return server;
}
