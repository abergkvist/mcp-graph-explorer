// Builds data/trains.rl, the example store in the package, from data/source/:
//   node packages/server/scripts/make-store.mjs
// No network. See fetch-source.mjs for where the input comes from.
import { chmodSync, readFileSync, rmSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Database } from "@relate/relate";
import { parseCsv } from "./csv.mjs";
import { joinTracks, toMinutes } from "./trains.mjs";

const data = new URL("../../../data/", import.meta.url);
const source = (file) => parseCsv(readFileSync(new URL(`source/${file}`, data), "utf8"));
const store = fileURLToPath(new URL("trains.rl", data));

rmSync(store, { force: true });
const db = Database.open(store);
const connection = db.connect();

/** Empty values are left out, so that no property holds empty text. */
const compact = (row) => Object.fromEntries(Object.entries(row).filter(([, value]) => value !== "" && value !== null && value !== undefined));
const load = (rows, cypher) => {
  for (let i = 0; i < rows.length; i += 5000) connection.query(cypher, { rows: rows.slice(i, i + 5000).map(compact) });
};

for (const [label, property] of [["Agency", "agency_id"], ["Route", "route_id"], ["Trip", "trip_id"], ["Stop", "stop_id"]]) {
  connection.query(`CREATE CONSTRAINT ${label.toLowerCase()}_id FOR (n:${label}) REQUIRE n.${property} IS UNIQUE`);
}
// Join keys that exist only while loading.
const KEYS = ["Stop", "StopTime"];
for (const label of KEYS) connection.query(`CREATE INDEX ${label.toLowerCase()}_key FOR (n:${label}) ON (n._key)`);

load(source("agency.txt").map((a) => ({ agency_id: a.agency_id, name: a.agency_name })),
  "UNWIND $rows AS row CREATE (n:Agency) SET n = row");
const routes = source("routes.txt");
load(routes.map((r) => ({
  agency: r.agency_id,
  route_id: r.route_id,
  name: r.route_long_name || r.route_short_name,
  route_type: Number(r.route_type),
})), `UNWIND $rows AS row MATCH (a:Agency {agency_id: row.agency})
CREATE (a)-[:HAS_ROUTE]->(:Route {route_id: row.route_id, name: row.name, route_type: row.route_type})`);
// In these feeds trip_short_name is empty and the route's short name is the train number.
const numbers = new Map(routes.map((r) => [r.route_id, r.route_short_name]));
load(source("trips.txt").map((t) => ({ route: t.route_id, trip_id: t.trip_id, number: t.trip_short_name || numbers.get(t.route_id), headsign: t.trip_headsign })),
  `UNWIND $rows AS row MATCH (r:Route {route_id: row.route})
CREATE (r)-[:HAS_TRIP]->(:Trip {trip_id: row.trip_id, number: row.number, headsign: row.headsign})`);

const stops = source("stops.txt");
const { signatures, thin, sections } = joinTracks(stops.map((s) => s.stop_id), source("trafikverket_stops.txt"), source("rinf_sections.csv"));
load(stops.map((s) => ({
  stop_id: s.stop_id,
  name: s.stop_name,
  latitude: Number(s.stop_lat),
  longitude: Number(s.stop_lon),
  signature: signatures.get(s.stop_id),
})), `UNWIND $rows AS row
CREATE (:Stop {_key: row.stop_id, stop_id: row.stop_id, name: row.name, signature: row.signature,
  location: point({latitude: row.latitude, longitude: row.longitude})})`);
load(thin.map(({ signature, name }) => ({ signature, name })),
  "UNWIND $rows AS row CREATE (:Stop {_key: row.signature, signature: row.signature, name: row.name})");

const times = source("stop_times.txt").map((t) => ({
  key: `${t.trip_id}:${t.stop_sequence}`,
  trip: t.trip_id,
  stop: t.stop_id,
  stop_sequence: Number(t.stop_sequence),
  arrival: t.arrival_time,
  departure: t.departure_time,
  arrival_minutes: toMinutes(t.arrival_time),
  departure_minutes: toMinutes(t.departure_time),
}));
load(times, `UNWIND $rows AS row MATCH (t:Trip {trip_id: row.trip}), (s:Stop {_key: row.stop})
CREATE (t)-[:HAS_STOP_TIME]->(:StopTime {_key: row.key, stop_sequence: row.stop_sequence, arrival: row.arrival,
  departure: row.departure, arrival_minutes: row.arrival_minutes, departure_minutes: row.departure_minutes})-[:AT]->(s)`);

// Consecutive stop times of a trip, by stop_sequence.
const byTrip = Map.groupBy(times, (time) => time.trip);
const next = [...byTrip.values()].flatMap((list) => {
  list.sort((a, b) => a.stop_sequence - b.stop_sequence);
  return list.slice(1).map((time, i) => ({ from: list[i].key, to: time.key }));
});
load(next, "UNWIND $rows AS row MATCH (a:StopTime {_key: row.from}), (b:StopTime {_key: row.to}) CREATE (a)-[:NEXT_STOP]->(b)");
load(sections, "UNWIND $rows AS row MATCH (a:Stop {_key: row.from}), (b:Stop {_key: row.to}) CREATE (a)-[:SECTION {km: row.km}]->(b)");

for (const label of KEYS) {
  connection.query(`DROP INDEX ${label.toLowerCase()}_key`);
  connection.query(`MATCH (n:${label}) REMOVE n._key`);
}

const print = (title, cypher) =>
  console.log(title, Object.fromEntries(connection.query(cypher).rows.map((row) => [row.name, row.n])));
print("nodes", "MATCH (n) RETURN labels(n)[0] AS name, count(*) AS n ORDER BY name");
print("relationships", "MATCH ()-[r]->() RETURN type(r) AS name, count(*) AS n ORDER BY name");
db.checkpoint();
console.log(`${(statSync(store).size / 1e6).toFixed(1)} MB`);
chmodSync(store, 0o644); // Relate creates it readable by the owner only
