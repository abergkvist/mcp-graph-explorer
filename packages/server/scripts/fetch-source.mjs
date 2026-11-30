// Writes data/source/, the input of make-store.mjs, from a directory with train GTFS files, the
// Trafiklab station mapping and the RINF SPARQL endpoint. The only script that uses the network:
//   node packages/server/scripts/fetch-source.mjs <GTFS directory>
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseCsv, toCsv } from "./csv.mjs";

const DAY = "20261208";
const MAPPING = "https://api.trafiklab.se/v2/samtrafiken/gtfs/extra/trafikverket_stops.txt";
const RINF = "https://rinf.data.era.europa.eu/api/v1/sparql/rinf";
const QUERY = `PREFIX era: <http://data.europa.eu/949/>
PREFIX eu-pub-country: <http://publications.europa.eu/resource/authority/country/>
SELECT DISTINCT ?sol ?length ?startUopid ?startName ?endUopid ?endName
WHERE {
  ?sol a era:SectionOfLine ; era:inCountry eu-pub-country:SWE ;
       era:lengthOfSectionOfLine ?length ; era:opStart ?s ; era:opEnd ?e .
  ?s era:uopid ?startUopid ; era:opName ?startName .
  ?e era:uopid ?endUopid ; era:opName ?endName .
}
ORDER BY ?sol ?startName ?endName`;

const directory = process.argv[2];
if (!directory) throw new Error("Usage: node packages/server/scripts/fetch-source.mjs <GTFS directory>");
const gtfs = (file, columns) => parseCsv(readFileSync(join(directory, file), "utf8"), columns);

async function download(url, columns, options) {
  const response = await fetch(url, { signal: AbortSignal.timeout(120_000), ...options });
  if (!response.ok) throw new Error(`${url} answered ${response.status}`);
  const text = await response.text();
  if (!parseCsv(text, columns).length) throw new Error(`${url} gave no rows`);
  return text;
}

const services = new Set(
  gtfs("calendar_dates.txt", ["service_id", "date", "exception_type"])
    .filter((row) => row.date === DAY && row.exception_type === "1")
    .map((row) => row.service_id),
);
const trips = gtfs("trips.txt", ["trip_id", "route_id", "service_id"]).filter((row) => services.has(row.service_id));
if (!trips.length) throw new Error(`No trips run on ${DAY}`);
const tripIds = new Set(trips.map((row) => row.trip_id));
const stopTimes = gtfs("stop_times.txt", ["trip_id", "stop_id", "stop_sequence", "pickup_type", "drop_off_type"]).filter((row) => tripIds.has(row.trip_id));
const routeIds = new Set(trips.map((row) => row.route_id));
const routes = gtfs("routes.txt", ["route_id", "agency_id"]).filter((row) => routeIds.has(row.route_id));
const agencyIds = new Set(routes.map((row) => row.agency_id));
const agencies = gtfs("agency.txt", ["agency_id"]).filter((row) => agencyIds.has(row.agency_id));
const stops = gtfs("stops.txt", ["stop_id"]);

const mapping = await download(MAPPING, ["stop_id", "trafikverket_signature"]);
const rinf = await download(RINF, ["length", "startUopid", "startName", "endUopid", "endName"], {
  method: "POST",
  headers: { accept: "text/csv" },
  body: new URLSearchParams({ query: QUERY }),
});

// Everything was read and checked; only now is anything written.
const by = (...keys) => (a, b) => {
  for (const key of keys) {
    const order = a[key].localeCompare(b[key], "en", { numeric: true });
    if (order) return order;
  }
  return 0;
};
const target = new URL("../../../data/source/", import.meta.url);
mkdirSync(target, { recursive: true });
const write = (file, rows, columns, order) => {
  writeFileSync(new URL(file, target), toCsv(rows.sort(order), columns));
  console.log(`${file}: ${rows.length} rows`);
};
write("agency.txt", agencies, ["agency_id", "agency_name"], by("agency_id"));
write("routes.txt", routes, ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"], by("route_id"));
write("trips.txt", trips, ["trip_id", "route_id", "trip_short_name", "trip_headsign"], by("trip_id"));
write("stop_times.txt", stopTimes, ["trip_id", "stop_id", "stop_sequence", "arrival_time", "departure_time", "pickup_type", "drop_off_type"], by("trip_id", "stop_sequence"));
write("stops.txt", stops, ["stop_id", "stop_name", "stop_lat", "stop_lon"], by("stop_id"));
writeFileSync(new URL("trafikverket_stops.txt", target), mapping);
writeFileSync(new URL("rinf_sections.csv", target), rinf);
console.log(`trafikverket_stops.txt: ${parseCsv(mapping).length} rows\nrinf_sections.csv: ${parseCsv(rinf).length} rows`);
