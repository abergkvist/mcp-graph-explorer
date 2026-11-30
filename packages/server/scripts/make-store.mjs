// Builds data/rinf.rl, the example store in the package, from docker/seed.cypher:
//   node packages/server/scripts/make-store.mjs
// Builds of the same input are byte for byte identical.
import { chmodSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";

const root = new URL("../../../", import.meta.url);
const store = fileURLToPath(new URL("data/rinf.rl", root));
// Relate takes one statement at a time.
const statements = readFileSync(new URL("docker/seed.cypher", root), "utf8")
  .replace(/^\s*\/\/.*$/gm, "")
  .split(/;\s*$/m)
  .map((statement) => statement.trim())
  .filter(Boolean);

mkdirSync(new URL("data/", root), { recursive: true });
rmSync(store, { force: true });
const connection = Database.open(store).connect();
for (const statement of statements) connection.query(statement);
const count = (cypher) => connection.query(cypher).rows[0].n;
console.log(`${count("MATCH (n) RETURN count(n) AS n")} nodes, ${count("MATCH ()-[r]->() RETURN count(r) AS n")} relationships`);
chmodSync(store, 0o644); // Relate creates it readable by the owner only
