# Swedish Train Traffic as the Example Graph Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The bundled Relate store holds one day of Swedish train traffic (GTFS) joined to the tracks (RINF).

**Architecture:** One script cuts the sources to `data/source/` (the only network use). A pure module turns those files into nodes and relationships, and one script loads them into `data/trains.rl`. The server only changes which store the build copies.

**Tech Stack:** Node 22 scripts (`.mjs`, no new dependencies), `@relate/relate` 1.4.0, vitest.

**Spec:** [docs/superpowers/specs/2026-12-01-gtfs-example-graph-design.md](../specs/2026-12-01-gtfs-example-graph-design.md)

## Global Constraints

- The day is **20261208**.
- RINF is used only to form `SECTION`. A section end that matches no stop becomes a thin `:Stop` with `signature` and `name` only. Nothing is derived to close gaps.
- Signature rule: remove a leading `SE`, upper-case the rest (`SEFln` is `FLN`).
- One `SECTION {km}` per pair of places, shortest length, no loops, direction as RINF's start and end.
- Empty values are left out, never stored as empty text.
- No API keys, no data from Trafikverket's own API. The build of the store uses no network.
- No change to the server's `src/` or the view.
- Code, comments and docs in English. Only the tests listed here.
- Branch `feat/gtfs-example`. Every commit message ends with the repository's attribution line.

## Sources

| What | Where |
|---|---|
| Full train GTFS | a directory given as an argument; today `/Users/anders/GitHub/gtfs_neo4j/data/gtfs` |
| Mapping | `https://api.trafiklab.se/v2/samtrafiken/gtfs/extra/trafikverket_stops.txt` (no key; `stop_id,trafikverket_signature`, with BOM) |
| RINF | `https://rinf.data.era.europa.eu/api/v1/sparql/rinf`, POST form field `query`, `Accept: text/csv` |

## Review Focus

1. `get_schema` on a store about 700 times larger: it reads everything within the server's budget, with no "sampled" note. Task 2.
2. CSV fields with commas, quotes or line breaks, and a BOM: parsed as one field. Task 1.
3. A stop with two signatures: both lead to the same node, the network does not split. Task 1.
4. The mapping URL or RINF answers with an error page: the script fails and `data/source/` is left as it was. Task 1.
5. Times past midnight (`25:10:00`): stored as written, minutes counted past 1440. Task 1.

## File Structure

| File | Responsibility |
|---|---|
| `packages/server/scripts/csv.mjs` | Reading and writing CSV |
| `packages/server/scripts/trains.mjs` | Pure rules: signatures, times, joining tracks |
| `packages/server/scripts/fetch-source.mjs` | Writes `data/source/` |
| `packages/server/scripts/make-store.mjs` | Builds `data/trains.rl` from `data/source/` (rewritten) |
| `packages/server/test/trains.test.ts` | Tests for `csv.mjs` and `trains.mjs` |

---

### Task 1: Rules and source files

**Files:**
- Create: `packages/server/scripts/csv.mjs`, `packages/server/scripts/trains.mjs`, `packages/server/scripts/fetch-source.mjs`, `packages/server/test/trains.test.ts`, `data/source/*`

**Interfaces (produced):**
- `parseCsv(text: string, required?: string[]): Record<string, string>[]` — comma-separated, quoted fields, BOM removed; throws `Missing column <name>` when a required column is absent.
- `toCsv(rows: Record<string, string>[], columns: string[]): string`
- `toSignature(uopid: string): string`
- `toMinutes(time: string): number | null` — `null` for empty text.
- `joinTracks(stopIds: string[], mapping: {stop_id, trafikverket_signature}[], rinf: {startUopid, startName, endUopid, endName, length}[]): { signatures: Map<string, string>, thin: {signature: string, name: string}[], sections: {from: string, to: string, km: number}[] }`
  - `signatures`: stop id to its first signature in file order.
  - `from` and `to` are a `stop_id` for a GTFS stop, else the signature of a thin stop.
  - Mapping rows for ids not in `stopIds` are ignored.

- [ ] **Step 1: Write the failing tests**

```ts
import { describe, expect, it } from "vitest";
import { parseCsv, toCsv } from "../scripts/csv.mjs";
import { joinTracks, toMinutes, toSignature } from "../scripts/trains.mjs";

const section = (a: string, b: string, length: string) =>
  ({ startUopid: `SE${a}`, startName: `name ${a}`, endUopid: `SE${b}`, endName: `name ${b}`, length });
const row = (stop_id: string, trafikverket_signature: string) => ({ stop_id, trafikverket_signature });

describe("train data rules", () => {
  it("reads quoted CSV with a BOM and refuses a page that is not the file", () => {
    const rows = [{ a: "x, \"y\"\nz", b: "" }];
    expect(parseCsv("﻿" + toCsv(rows, ["a", "b"]), ["a", "b"])).toEqual(rows);
    expect(() => parseCsv("<!doctype html>\n<p>Error</p>", ["stop_id"])).toThrow("Missing column stop_id");
  });
  it("turns an RINF id into a signature", () => {
    expect(toSignature("SEFln")).toBe("FLN");
    expect(toSignature("SESea")).toBe("SEA");
    expect(toSignature("SE00111")).toBe("00111");
  });
  it("counts minutes past midnight", () => {
    expect(toMinutes("06:05:00")).toBe(365);
    expect(toMinutes("25:10:00")).toBe(1510);
    expect(toMinutes("")).toBeNull();
  });
  it("joins tracks to stops and keeps the rest as thin stops", () => {
    const joined = joinTracks(
      ["1", "2"],
      [row("1", "AAA"), row("1", "AAB"), row("2", "bbb"), row("9", "XX")],
      [
        section("Aaa", "Mid", "2.5E0"),
        section("Mid", "Aaa", "1.5E0"), // the same pair: the shortest is kept
        section("Aab", "Aaa", "0.1E0"), // both signatures of stop 1: a loop
        section("Mid", "Bbb", "3.0E0"),
        section("Bbb", "Xx", "4.0E0"), // mapped to a stop that is not in the GTFS data
      ],
    );
    expect([...joined.signatures]).toEqual([["1", "AAA"], ["2", "BBB"]]);
    expect(joined.thin).toEqual([{ signature: "MID", name: "name Mid" }, { signature: "XX", name: "name Xx" }]);
    expect(joined.sections).toEqual([
      { from: "1", to: "MID", km: 1.5 },
      { from: "MID", to: "2", km: 3 },
      { from: "2", to: "XX", km: 4 },
    ]);
  });
});
```

For a pair, the direction of the first row seen is kept.

- [ ] **Step 2: Run to see them fail**

Run: `pnpm exec vitest run packages/server/test/trains.test.ts`
Expected: FAIL, cannot find `../scripts/csv.mjs`

- [ ] **Step 3: Implement `csv.mjs` and `trains.mjs`** to the interfaces above.

- [ ] **Step 4: Run to see them pass**

Run: `pnpm exec vitest run packages/server/test/trains.test.ts`
Expected: PASS

- [ ] **Step 5: Write `fetch-source.mjs`**

`node packages/server/scripts/fetch-source.mjs <GTFS directory>`

- Trips on 20261208 by `service_id` in `calendar_dates.txt` (`exception_type` 1); their `stop_times`; only their routes and agencies; **all** of `stops.txt`.
- Writes `agency.txt`, `routes.txt`, `trips.txt`, `stop_times.txt`, `stops.txt` with only the columns the spec's table uses plus the join keys (`agency_id`, `route_id`, `trip_id`, `stop_id`; not `service_id`), sorted by id (and `stop_sequence`).
- Writes `trafikverket_stops.txt` as fetched and `rinf_sections.csv` as returned.
- RINF query:

```sparql
PREFIX era: <http://data.europa.eu/949/>
PREFIX eu-pub-country: <http://publications.europa.eu/resource/authority/country/>
SELECT DISTINCT ?sol ?length ?startUopid ?startName ?endUopid ?endName
WHERE {
  ?sol a era:SectionOfLine ; era:inCountry eu-pub-country:SWE ;
       era:lengthOfSectionOfLine ?length ; era:opStart ?s ; era:opEnd ?e .
  ?s era:uopid ?startUopid ; era:opName ?startName .
  ?e era:uopid ?endUopid ; era:opName ?endName .
}
ORDER BY ?sol ?startName ?endName
```

- Fetch and check everything (HTTP status, required columns, at least one row) **before** writing any file.

Run it with the directory above. Expected: it prints row counts, among them 2949 trips, 28734 stop times, 619 stops, about 1040 mapping rows and about 1184 sections. Run it with a directory that does not exist. Expected: an error, and `git status` shows `data/source` unchanged.

- [ ] **Step 6: Commit** — `feat: collect the sources of the train graph`

---

### Task 2: Build the store and make it the example

**Files:**
- Rewrite: `packages/server/scripts/make-store.mjs`
- Create: `data/trains.rl`
- Delete: `data/rinf.rl`
- Modify: `packages/server/build.mjs`, `packages/server/test/relate.test.ts`, `packages/server/test/smoke.mjs`

**Interfaces:**
- Consumes: `parseCsv`, `toMinutes`, `joinTracks`; `data/source/`
- Produces: `data/trains.rl`, copied by the build to `dist/example.rl`

- [ ] **Step 1: Move the tests to the new store (failing)**

In `relate.test.ts`, point `store` at `data/trains.rl` and replace the two tests that depend on the old data:

```ts
  it("reads the example store and cuts at maxRows", async () => {
    const count = async (cypher: string) => (await runner.run(cypher)).rows[0]![0];
    expect(await count("MATCH (t:Trip) RETURN count(t)")).toBe(2949);
    expect(await count("MATCH (st:StopTime) RETURN count(st)")).toBe(28734);
    expect(await count("MATCH (s:Stop) WHERE s.stop_id IS NOT NULL RETURN count(s)")).toBe(619);
    expect(await count("MATCH (t1:Trip)-[:HAS_STOP_TIME]->()-[:NEXT_STOP]->()<-[:HAS_STOP_TIME]-(t2) WHERE t1 <> t2 RETURN count(*)")).toBe(0);
    expect(await count("MATCH (s:Stop) WHERE s.stop_id IS NULL AND NOT (s)-[:SECTION]-() RETURN count(s)")).toBe(0);
    const cut = await runner.run("MATCH (t:Trip) RETURN t.trip_id AS id LIMIT $n", { n: 5 }, 2);
    expect(cut).toMatchObject({ keys: ["id"], truncated: true });
    expect(cut.rows).toHaveLength(2);
  });
  it("reads the whole schema, without sampling", async () => {
    const schema = await readSchema(runner, adapterFor("relate"));
    expect(schema.dialect).toBe("relate");
    expect(schema.notes).toEqual([]);
    expect(schema.labels.map((l) => l.label).sort()).toEqual(["Agency", "Route", "Stop", "StopTime", "Trip"]);
  }, 40_000);
```

In `smoke.mjs`, ask `MATCH (t:Trip) RETURN count(t) AS n` and expect `[[2949]]`.

Run: `pnpm test`
Expected: FAIL, the store cannot be opened

- [ ] **Step 2: Rewrite `make-store.mjs`**

- Reads only `data/source/`. Removes and rebuilds `data/trains.rl`, mode `0644`.
- Uniqueness constraints first: `Agency.agency_id`, `Route.route_id`, `Trip.trip_id`, `Stop.stop_id`.
- Loads in the spec's seeding order with `UNWIND $rows` in batches; empty values are removed from the row objects, so no property is set.
- Properties as in the spec's table. `Stop.location` is `point({latitude, longitude})`; `route_type`, `stop_sequence` and the minutes are integers.
- Temporary properties may carry join keys (`_key`); remove them and their indexes before the end.
- Ends with `db.checkpoint()` and prints counts per label and relationship type and the file size.

Run: `node packages/server/scripts/make-store.mjs`
Expected: 2949 `Trip`, 28734 `StopTime`, about 1329 `Stop`, about 1183 `SECTION`; a file of roughly 18 MB.

- [ ] **Step 3: Check reproducibility**

Build twice and compare with `git hash-object data/trains.rl`. Write down whether they are identical, for Task 3. A difference is not a failure.

- [ ] **Step 4: Point the build at the new store**

`build.mjs` copies `../../data/trains.rl` to `dist/example.rl`. Delete `data/rinf.rl`.

- [ ] **Step 5: Run everything**

Run: `pnpm test && pnpm typecheck && pnpm smoke`
Expected: PASS, ending with `smoke: ok`

- [ ] **Step 6: Measure**

With a throwaway script outside the repository, open the store with `createRelateRunner`, run `readSchema`, and print the time and `process.memoryUsage().rss`. Expected: well within 20 seconds. Write both down for Task 3.

- [ ] **Step 7: Commit** — `feat: train traffic as the example graph`

---

### Task 3: Documentation

**Files:**
- Modify: `README.md`, `LICENSE`, `docs/relate-notes.md`, version in `packages/server/package.json` and `server.json` if needed

- [ ] **Step 1: README**

- "The default database": what it contains (day, counts), the schema diagram from the spec, 4 example questions that fit within 500 nodes (try each query against the store first), and the two gap queries from the spec with their counts.
- "Relate mode": link `data/trains.rl`.
- "Data": GTFS Sverige 2 and the mapping from Trafiklab (CC0), RINF from the European Union Agency for Railways; not affiliated with Trafiklab, Samtrafiken or any operator; not for travel or operations; how to refresh and rebuild with the two scripts.
- The BOLT demo section: its data is the Dalarna railway network in `docker/seed.cypher`, no longer the same as the default.
- "Development": the two scripts.
- Known gaps: stops without track, no SL traffic, Danish stops without track.

- [ ] **Step 2: LICENSE** — replace the appended paragraph: the RINF data (`docker/seed.cypher`, and within `data/source/rinf_sections.csv`, `data/trains.rl` and `dist/example.rl`) is not covered by the Apache License; the GTFS data from Trafiklab is CC0 1.0.

- [ ] **Step 3: Version** — run `npm view mcp-graph-explorer version`. If it is `0.2.0`, set `0.3.0` in `packages/server/package.json` and twice in `server.json`; otherwise leave `0.2.0`.

- [ ] **Step 4: `docs/relate-notes.md`** — add the measured store size, reproducibility, schema time and memory.

- [ ] **Step 5: Check**

Run: `pnpm test && pnpm smoke`
Expected: PASS

- [ ] **Step 6: Commit** — `docs: the train graph`

---

## After the tasks (by hand)

In Claude Desktop with a local build and no `env`: ask the README's example questions, switch to the geographic layout, and expand a busy station.
