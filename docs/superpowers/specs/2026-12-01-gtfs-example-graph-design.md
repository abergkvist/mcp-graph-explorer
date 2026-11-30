# Swedish train traffic as the example graph (step 2)

## Intent

The bundled example (82 points and 84 sections of line) is too small to be interesting. The new
default graph joins one day of Swedish train timetables (GTFS) with the tracks (RINF), so that a
person, or the hackathon jury, can ask questions that follow several relationships: which operators
call here, where a train goes, which stations the track connects.

## Goals

- A new default Relate store with one day of train traffic and the track network.
- It can be rebuilt from files in this repository, without network or API keys.
- Gaps between the two sources can be found with a query, so they can be fixed later.

## Non-goals

- Closing the gaps. That is a later iteration.
- A generic `seed` command.
- Denmark, Stockholm's SL traffic, other days, transfers.
- Changing the server or the view.

## Anti-goals

- RINF adding anything but track: it is used only to form `SECTION`.
- Data that looks derived or complete when it is not.

## Constraints

- Relate has no `LOAD CSV` or APOC, takes one statement per call and holds the whole graph in memory.
- The store is checked in and ships in the npm package. Measured: about 140 bytes per node or
  relationship, which gives an estimated 18 MB for this data (about 2 MB compressed).
- Data: GTFS Sverige 2 and `trafikverket_stops.txt` from Trafiklab are CC0. RINF is not covered by
  Apache-2.0. No data from Trafikverket's own API.

## Approaches

**Stations with no match in RINF** (about a third of the day's stop sequences lack track)

1. Insert them into the track using the timetable order. One network, but estimated geometry.
2. Link them from the timetable with a second relationship type.
3. **Leave them without track (chosen)** and look into the gaps later.

**RINF section ends that are not GTFS stops**

1. Skip those sections: 196 of 1,183 sections remain, in 72 separate parts.
2. **Merge them as thin `:Stop` nodes (chosen):** one network of 1,112 places.

**Seeding**

1. **A build script for this data (chosen).**
2. The generic `seed <file.cypher> --data <dir>` command. More design and testing than there is time
   for before 11 December.

## The graph

```
(:Agency)-[:HAS_ROUTE]->(:Route)-[:HAS_TRIP]->(:Trip)-[:HAS_STOP_TIME]->(:StopTime)-[:AT]->(:Stop)
(:StopTime)-[:NEXT_STOP]->(:StopTime)
(:Stop)-[:SECTION {km}]->(:Stop)
```

| Label | Properties | From |
|---|---|---|
| `Agency` | `agency_id`, `name` | `agency.txt` |
| `Route` | `route_id`, `name` (long name, else short), `route_type` (integer) | `routes.txt` |
| `Trip` | `trip_id`, `number` (`trip_short_name`, else the route's short name if the route has one trip), `headsign` | `trips.txt`, `routes.txt` |
| `StopTime` | `stop_sequence`, `arrival`, `departure` (text, may pass `24:00:00`), `arrival_minutes`, `departure_minutes` (no arrival at a trip's first stop, no departure at its last), `pickup_type`, `drop_off_type` | `stop_times.txt` |
| `Stop` | `stop_id`, `name`, `location` (WGS 84 point), `signature` | `stops.txt`, mapping |

Empty values are left out rather than stored as empty text.

## Seeding order

1. `Agency`, `Route`, `Trip` for the trips that run on **8 December 2026**
   (`calendar_dates.txt`), and only the routes and agencies they need.
2. `Stop` for the stops those trips call at **and** every other stop in `stops.txt`, then
   `StopTime`, `AT` and `NEXT_STOP` (consecutive `stop_sequence` order within a trip).
3. Signatures from `trafikverket_stops.txt`, in upper case. Some stops have two: both lead to the
   same node.
4. `SECTION` from RINF. A section end `SEFln` is the signature `FLN`: the leading `SE` is removed and
   the rest upper-cased. An end that matches no stop is merged as a thin `:Stop` with `signature` and
   `name` only. One `SECTION` per pair of places (parallel tracks collapse, shortest length kept), no
   loops from a stop to itself. The direction is RINF's start and end and does not restrict traffic.
5. Uniqueness constraints on the id properties, then `checkpoint()`.

The gaps are then:

```cypher
MATCH (s:Stop) WHERE s.stop_id IS NULL RETURN s            // track places no train in GTFS calls at
MATCH (s:Stop) WHERE NOT (s)-[:SECTION]-() RETURN s        // GTFS stops with no track
```

## Files

- `data/source/`: the input, checked in. The GTFS files cut to the chosen day, the mapping file, and
  the RINF sections as the endpoint returns them (start and end `uopid` and name, length).
- One script refreshes `data/source/` from a directory of full GTFS files, the Trafiklab mapping URL
  and the RINF SPARQL endpoint. It is the only part that uses the network.
- One script builds the store from `data/source/`. It replaces `make-store.mjs`.
- The store replaces `data/rinf.rl`. The build still copies it to `dist/example.rl`.
- `docker/seed.cypher` stays as the example data for the Bolt databases.

## Documentation

README: what the default graph now contains, its schema, example questions, the known gaps, and the
sources with their terms (also in `LICENSE`). It says the project is not affiliated with Trafiklab,
Samtrafiken or any operator, and that the data must not be used for travel or operations. The version
becomes 0.3.0 if 0.2.0 has been published, else it stays.

## Tests

Only what is needed:

- Unit: the signature rule and the merging of sections.
- The existing runner tests move to the new store, with its counts, including that every
  `NEXT_STOP` stays within one trip.
- Smoke: the installed package answers a query from the new example.

## Left to the builder

Script and file names, batch sizes, and how the CSV files are parsed.

## Done when

- `npx` with no settings shows train traffic.
- `get_schema` answers on the new store within the server's time limits, and the process's memory use
  is written down.
- The store is checked in, and its size and whether two builds are identical are written down.
- The existing tests pass.

## Calls made without asking

- The thin stops get `name` from RINF (they would otherwise show only a signature).
- Every stop in `stops.txt` is a node, also those without traffic on the chosen day.
- The input is checked in, cut to one day, so the store can be rebuilt without an API key.
- `docker/seed.cypher` is kept for the Bolt databases.

## Later

Closing the gaps (Denmark's RINF file, small halts missing in RINF), SL, more days, the generic `seed`
command, and adapting the graph.
