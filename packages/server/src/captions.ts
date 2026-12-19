import type { Config } from "./config.ts";
import { stateFile, type Env } from "./state.ts";

/** Per label, the property the view shows as a node's caption. */
export type Captions = Record<string, string>;

export interface CaptionStore {
  write(captions: Captions): void;
  read(): Captions;
}

/** Kept on the server because every answer opens a new view, which forgets what the user chose in the one before. */
export function createCaptionStore(config: Pick<Config, "uri" | "database">, env?: Env): CaptionStore {
  const file = stateFile<Captions>(config, "captions", env);
  return {
    write(captions) {
      file.write(Object.keys(captions).length ? captions : null);
    },
    read() {
      const stored = file.read();
      if (!stored || typeof stored !== "object") return {};
      return Object.fromEntries(Object.entries(stored).filter(([, property]) => typeof property === "string"));
    },
  };
}
