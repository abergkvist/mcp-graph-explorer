// Runs Cypher in Relate, embedded in this process, against a store file opened read-only.
// The engine rejects writes. Several processes can read the same store at once.
import type { Connection, Database, ParamValue } from "@relate/relate";
import { LIMITS } from "./config.ts";
import { createConverter, type RelateModule } from "./relate-values.ts";
import type { QueryRunner } from "./runner.ts";

// Loaded only when Relate is used: it is an optional dependency with a native library.
async function loadRelate(): Promise<RelateModule> {
  const loaded = (await import("@relate/relate")) as RelateModule & { default?: RelateModule };
  return loaded.default ?? loaded;
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

export function createRelateRunner(store: string, load: () => Promise<RelateModule> = loadRelate): QueryRunner {
  let opened: Promise<{ db: Database; convert: (value: unknown) => unknown; idle: Connection[] }> | undefined;

  async function open() {
    const relate = await load().catch((error: unknown) => {
      throw new Error(
        `Relate could not be loaded on this machine: ${reason(error)}. It runs on macOS and Linux (x64, arm64) and ` +
          "Windows (x64); Linux x64 needs glibc 2.39 or later. To use a Bolt database instead, set GRAPH_URI.",
      );
    });
    try {
      return { db: relate.Database.open(store, { readOnly: true }), convert: createConverter(relate), idle: [] };
    } catch (error) {
      throw new Error(`Cannot open the Relate store ${store}: it is missing, not a Relate store, or open for writing elsewhere (${reason(error)}).`);
    }
  }

  return {
    accessMode: "read",
    async run(cypher, params = {}, maxRows = LIMITS.maxRows) {
      // Shared by calls that arrive together; forgotten on failure, so that the next call tries again.
      opened ??= open().catch((error: unknown) => {
        opened = undefined;
        throw error;
      });
      const { db, convert, idle } = await opened;
      // A connection cannot be closed, and after some 12,000 of them every query fails, so they are
      // reused. There are as many as the most queries that have run side by side.
      let connection = idle.pop();
      if (!connection) {
        connection = db.connect();
        connection.setStatementTimeout(LIMITS.timeoutMs);
      }
      // Relate materializes the whole result; there is nothing to stop early.
      const result = await connection
        .queryAsync(cypher, params as Record<string, ParamValue>)
        .finally(() => idle.push(connection));
      return {
        keys: result.columns,
        rows: result.rows.slice(0, maxRows).map((row) => result.columns.map((key) => convert(row[key]))),
        truncated: result.rows.length > maxRows,
      };
    },
    async runShow() {
      throw new Error("Not supported with Relate");
    },
    async close() {
      opened = undefined; // Relate has no close; the store is let go when the process ends
    },
  };
}
