// Embedded Relate returns its own value types. These become neo4j-driver values, so that the
// normalizer and everything after it treat Relate like a database reached over Bolt.
import neo4j from "neo4j-driver";
import type { Node, Relationship } from "neo4j-driver";
import type {
  CypherDate, CypherDateTime, CypherDuration, CypherLocalDateTime, CypherLocalTime, CypherPoint, CypherTime,
  CypherVector, NodeValue, RelationshipValue,
} from "@relate/relate";

export type RelateModule = typeof import("@relate/relate");

/**
 * What Relate marked a decoded node or relationship as. A user map can have the same keys but not
 * the marker. It is internal to the package, so the version is pinned.
 */
function entityKind(value: object): unknown {
  const marker = Object.getOwnPropertySymbols(value).find((s) => s.description === "relate.decoded");
  return marker && (value as Record<symbol, unknown>)[marker];
}

const isEntity = (value: unknown, kind: "node" | "relationship"): boolean =>
  typeof value === "object" && value !== null && entityKind(value) === kind;

/** Relate returns a path as a plain array: node, relationship, node, and so on. */
function isPath(items: unknown[]): boolean {
  if (items.length < 3 || items.length % 2 === 0) return false;
  if (!items.every((item, i) => isEntity(item, i % 2 ? "relationship" : "node"))) return false;
  for (let i = 1; i < items.length; i += 2) {
    const { startElementId: from, endElementId: to } = items[i] as RelationshipValue;
    const before = (items[i - 1] as NodeValue).elementId;
    const after = (items[i + 1] as NodeValue).elementId;
    if (!(from === before && to === after) && !(from === after && to === before)) return false;
  }
  return true;
}

export function createConverter(relate: RelateModule): (value: unknown) => unknown {
  const { types, int } = neo4j;
  // The typings allow only numbers or only Integers; Relate gives numbers, and BigInts when large.
  const create = <T>(type: unknown, ...args: unknown[]) => new (type as new (...a: unknown[]) => T)(...args);

  const map = (value: object) => Object.fromEntries(Object.entries(value).map(([key, item]) => [key, convert(item)]));
  const node = (n: NodeValue): Node => create(types.Node, int(n.id), n.labels, map(n.properties), n.elementId);
  const relationship = (r: RelationshipValue): Relationship =>
    create(types.Relationship, int(r.id), int(r.startId), int(r.endId), r.type, map(r.properties), r.elementId, r.startElementId, r.endElementId);

  const path = (items: unknown[]) => {
    const segments = [];
    for (let i = 1; i < items.length; i += 2) {
      segments.push(create(types.PathSegment, node(items[i - 1] as NodeValue), relationship(items[i] as RelationshipValue), node(items[i + 1] as NodeValue)));
    }
    return create(types.Path, node(items[0] as NodeValue), node(items.at(-1) as NodeValue), segments);
  };

  const others: [new (...args: never[]) => object, (value: never) => unknown][] = [
    [relate.CypherPoint, (p: CypherPoint) => create(types.Point, p.srid, p.x, p.y, p.z)],
    [relate.CypherDate, (d: CypherDate) => create(types.Date, d.year, d.month, d.day)],
    [relate.CypherDateTime, (d: CypherDateTime) =>
      create(types.DateTime, d.year, d.month, d.day, d.hour, d.minute, d.second, d.nanosecond, d.offsetSeconds, d.zone ?? undefined)],
    [relate.CypherLocalDateTime, (d: CypherLocalDateTime) =>
      create(types.LocalDateTime, d.year, d.month, d.day, d.hour, d.minute, d.second, d.nanosecond)],
    [relate.CypherTime, (t: CypherTime) => create(types.Time, t.hour, t.minute, t.second, t.nanosecond, t.offsetSeconds)],
    [relate.CypherLocalTime, (t: CypherLocalTime) => create(types.LocalTime, t.hour, t.minute, t.second, t.nanosecond)],
    [relate.CypherDuration, (d: CypherDuration) => create(types.Duration, d.months, d.days, d.seconds, d.nanos)],
    [relate.CypherVector, (v: CypherVector) => v.values],
  ];

  function convert(value: unknown): unknown {
    if (typeof value !== "object" || value === null) return value;
    if (Array.isArray(value)) return isPath(value) ? path(value) : value.map(convert);
    if (isEntity(value, "node")) return node(value as NodeValue);
    if (isEntity(value, "relationship")) return relationship(value as RelationshipValue);
    const other = others.find(([type]) => value instanceof type);
    return other ? other[1](value as never) : map(value);
  }
  return convert;
}
