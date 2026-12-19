import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { completeKeyword, completeNames } from "../src/completion.ts";

/** The offered words with the cursor at the end of `text`. */
const offered = (text: string, explicit = false) =>
  completeKeyword(new CompletionContext(EditorState.create({ doc: text }), text.length, explicit))
    ?.options.map((option) => option.label) ?? [];

describe("completeKeyword", () => {
  it("offers keywords that start with the word, in upper case", () => {
    expect(offered("opt")).toEqual(["OPTIONAL"]);
    expect(offered("MATCH (n)\nDet")).toEqual(["DETACH"]);
    expect(offered("// don't\nma")).toEqual(["MATCH"]);
    expect(offered("WHERE n.name = 'a' an")).toEqual(["AND"]);
  });

  it("offers on request from fewer than two letters", () => {
    expect(offered("RETURN n")).toEqual([]);
    expect(offered("m", true)).toContain("MATCH");
    expect(offered("MATCH (n) ", true)).toContain("RETURN");
  });

  it("offers nothing for a whole keyword or other letters", () => {
    expect(offered("match")).toEqual([]);
    expect(offered("mc")).toEqual([]);
  });

  it.each(["'op", "\"it's op", "// op", "/* a\nop", "`my op", "(n:op", "n.op", "$op", "[:KNOWS|li"])(
    "offers nothing in %j",
    (text) => expect(offered(text, true)).toEqual([]),
  );
});

const names = {
  labels: ["Person", "Place", "My Label"],
  relationshipTypes: ["KNOWS", "LIVES_IN"],
  nodeProperties: { Person: ["age", "name"], Place: ["city", "name"], "": ["tag"] },
  relationshipProperties: { KNOWS: ["since"] },
};
/** The names offered with the cursor at the end of `text`. */
const named = (text: string) =>
  completeNames(new CompletionContext(EditorState.create({ doc: text }), text.length, false), names)
    ?.options.map((option) => option.label) ?? [];

describe("completeNames", () => {
  it("offers labels in a node and types in a relationship", () => {
    expect(named("MATCH (n:")).toEqual(["Person", "Place", "My Label"]);
    expect(named("MATCH (n:Person|")).toContain("Place");
    expect(named("MATCH (a)-[r:")).toEqual(["KNOWS", "LIVES_IN"]);
    expect(named("MATCH (a)-[:KNOWS|")).toContain("LIVES_IN");
  });

  it("quotes names that need it", () => {
    const result = completeNames(new CompletionContext(EditorState.create({ doc: "MATCH (n:" }), 9, false), names)!;
    expect(result.options.map((option) => option.apply)).toContain("`My Label`");
  });

  it("offers the properties of what the variable was given", () => {
    expect(named("MATCH (n:Person) RETURN n.")).toEqual(["age", "name"]);
    expect(named("MATCH (n:Person|Place) WHERE n.")).toEqual(["age", "city", "name"]);
    expect(named("MATCH ()-[r:KNOWS]->() RETURN r.")).toEqual(["since"]);
    expect(named("MATCH (n) RETURN n.")).toEqual(["age", "city", "name", "since", "tag"]);
  });

  it("offers the properties of a pattern's map", () => {
    expect(named("MATCH (n:Place {")).toEqual(["city", "name"]);
    expect(named("MATCH (n:Person {name: 'a', ")).toEqual(["age", "name"]);
    expect(named("MATCH ()-[:KNOWS {")).toEqual(["since"]);
  });

  it.each(["MATCH (n:Person {name: '", "MATCH (n:Person) WHERE n.name = 'a:", "// (n:", "RETURN point({", "MATCH (n) RETURN 1."])(
    "offers nothing in %j",
    (text) => expect(named(text)).toEqual([]),
  );

  it("offers nothing until the names are read", () => {
    expect(completeNames(new CompletionContext(EditorState.create({ doc: "(n:" }), 3, false), undefined)).toBeNull();
  });
});
