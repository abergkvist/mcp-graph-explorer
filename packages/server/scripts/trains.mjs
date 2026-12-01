// The rules that join GTFS train traffic to the RINF track network.

/** RINF's "SEFln" is the signature FLN. */
export const toSignature = (uopid) => uopid.replace(/^SE/, "").toUpperCase();

/** Minutes after midnight of the service day; GTFS times may pass 24:00:00. */
export function toMinutes(time) {
  if (!time) return null;
  const [hours, minutes] = time.split(":").map(Number);
  return hours * 60 + minutes;
}

/**
 * RINF is used only to form sections of track. An end is a stop id when the mapping knows its
 * signature, else a thin stop. One section per pair of places, with the shortest length.
 */
export function joinTracks(stopIds, mapping, rinf) {
  const known = new Set(stopIds);
  const signatures = new Map(); // stop id -> its first signature
  const stopOf = new Map(); // every signature -> stop id
  for (const { stop_id, trafikverket_signature } of mapping) {
    if (!known.has(stop_id)) continue;
    const signature = trafikverket_signature.toUpperCase();
    if (!signatures.has(stop_id)) signatures.set(stop_id, signature);
    stopOf.set(signature, stop_id);
  }

  const thin = new Map();
  const place = (uopid, name) => {
    const signature = toSignature(uopid);
    const stop = stopOf.get(signature);
    if (stop) return stop;
    if (!thin.has(signature)) thin.set(signature, { signature, name });
    return signature;
  };

  const sections = new Map();
  for (const row of rinf) {
    const from = place(row.startUopid, row.startName);
    const to = place(row.endUopid, row.endName);
    if (from === to) continue;
    const km = Number(row.length);
    const pair = JSON.stringify([from, to].sort());
    const found = sections.get(pair);
    if (!found) sections.set(pair, { from, to, km });
    else found.km = Math.min(found.km, km);
  }
  return { signatures, thin: [...thin.values()], sections: [...sections.values()] };
}
