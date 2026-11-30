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
