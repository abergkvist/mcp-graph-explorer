#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { serveStdio } from "@modelcontextprotocol/server/stdio";
import { loadConfig } from "./config.ts";
import { adapterFor } from "./dialects/index.ts";
import { createRelateRunner } from "./relate-runner.ts";
import { createRunner } from "./runner.ts";
import { createSelectionStore } from "./selection.ts";
import { createServer } from "./server.ts";
import { createCaptionStore } from "./captions.ts";
import { createViewQueryStore } from "./view-query.ts";
import { type OntologyFile, readOntology } from "./ontology.ts";

// stdout belongs to MCP; log to stderr only.
function configOrExit() {
  try {
    return loadConfig(process.env);
  } catch (error) {
    console.error("graph-explorer:", error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
}

const config = configOrExit();
const runner = config.relate
  ? createRelateRunner(config.relate.store ?? fileURLToPath(new URL("./example.rl", import.meta.url)))
  : createRunner(config);
const adapter = adapterFor(config.dialect);
const selection = createSelectionStore(config);
const viewQuery = createViewQueryStore(config);
const captions = createCaptionStore(config);

const viewHtml = () => {
  try {
    return readFileSync(new URL("./view.html", import.meta.url), "utf8");
  } catch {
    return "<!doctype html><p>The view is not built. Run <code>pnpm build</code>.</p>";
  }
};

// Read once at startup and fail loudly: a server that silently serves no
// ontology is worse than one that refuses to start, because the gap only shows
// up as a wrong answer much later.
let ontology: OntologyFile | undefined;
if (config.ontologyPath) {
  try {
    ontology = readOntology(config.ontologyPath);
    console.error(`graph-explorer: ontology ${ontology.path} (${ontology.bytes} bytes, ${ontology.format})`);
  } catch (error) {
    console.error("graph-explorer:", error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else {
  console.error("graph-explorer: no GRAPH_ONTOLOGY set; get_ontology is not offered.");
}

if (config.accessMode === "write") {
  console.error("graph-explorer: WARNING: GRAPH_ACCESS_MODE=write. Queries can change and delete data.");
}

serveStdio(() => createServer({ runner, adapter, viewHtml, selection, viewQuery, captions, ontology }), {
  onerror: (error) => console.error("graph-explorer:", error.message),
});
process.stdin.on("end", () => void runner.close());
