import { CompletionContext } from "@codemirror/autocomplete";
import { EditorState } from "@codemirror/state";
import { describe, expect, it } from "vitest";
import { completeKeyword } from "../src/completion.ts";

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
