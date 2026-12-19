import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";
import type { SchemaNames } from "@mcp-graph-explorer/normalizer";

const KEYWORDS = (
  "MATCH OPTIONAL WHERE RETURN WITH AS DISTINCT ORDER BY ASC ASCENDING DESC DESCENDING SKIP LIMIT " +
  "UNWIND UNION ALL CALL YIELD CREATE MERGE SET REMOVE DELETE DETACH FOREACH ON " +
  "AND OR XOR NOT IN IS NULL TRUE FALSE STARTS ENDS CONTAINS EXISTS CASE WHEN THEN ELSE END"
).split(" ");

// Comments, strings and backticked names, closed or not. The highlighting mode misses some of
// these, so its syntax tree cannot tell where the cursor is.
const OPAQUE = /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\])*(?:'|$)|"(?:\\.|[^"\\])*(?:"|$)|`[^`]*(?:`|$)/g;

/** Offers keywords that start with the word at the cursor. */
export function completeKeyword(context: CompletionContext): CompletionResult | null {
  const word = context.matchBefore(/\w*/)!;
  const typed = word.text.toUpperCase();
  // From two letters on, or Enter after a variable such as `n` would turn it into a keyword.
  if ((typed.length < 2 && !context.explicit) || KEYWORDS.includes(typed)) return null;
  const before = context.state.sliceDoc(0, context.pos);
  // A label, type, property or parameter.
  if (/[:.$|&!]$/.test(before.slice(0, word.from))) return null;
  if ([...before.matchAll(OPAQUE)].some((match) => match.index + match[0].length === before.length)) return null;
  const options = KEYWORDS.filter((keyword) => keyword.startsWith(typed)).map((label) => ({ label, type: "keyword" }));
  // No validFor and no filtering by CodeMirror, which would also match letters further into a word.
  return options.length ? { from: word.from, options, filter: false } : null;
}

const blank = (text: string) => text.replace(OPAQUE, (match) => " ".repeat(match.length));
const written = (name: string) => (/^[\p{L}_][\p{L}\p{N}_]*$/u.test(name) ? name : `\`${name.replaceAll("`", "``")}\``);
const IDENT = String.raw`[\p{L}_][\p{L}\p{N}_]*`;
const unique = (lists: string[][]) => [...new Set(lists.flat())].sort((a, b) => a.localeCompare(b));
const pick = (from: Record<string, string[]>, keys: string[]) => keys.map((key) => from[key] ?? []);

/** The innermost open bracket at the end of `text`, with where it opened. */
function openBracket(text: string): { char: string; at: number; outer?: { char: string; at: number } } | undefined {
  const stack: { char: string; at: number }[] = [];
  const pairs: Record<string, string> = { ")": "(", "]": "[", "}": "{" };
  for (let at = 0; at < text.length; at++) {
    const char = text[at]!;
    if ("([{".includes(char)) stack.push({ char, at });
    else if (char in pairs && stack.at(-1)?.char === pairs[char]) stack.pop();
  }
  const top = stack.at(-1);
  return top && { ...top, outer: stack.at(-2) };
}

/** Labels or types written after the colons of a pattern, such as `:A|B` or `:A:B`. */
const namesIn = (pattern: string) =>
  [...pattern.matchAll(new RegExp(String.raw`[:|&]\s*!?\s*(${IDENT}|\x60[^\x60]*\x60)`, "gu"))].map((m) => m[1]!.replace(/^`|`$/g, ""));

/** What a variable was given in a pattern anywhere in the query: its labels, or its relationship types. */
function bound(text: string, variable: string): { labels: string[] } | { types: string[] } | undefined {
  const found = new RegExp(String.raw`(?<![\p{L}\p{N}_.])([(\[])\s*${variable}\s*((?::\s*[^)\]{]*)?)`, "gu").exec(text);
  if (!found || !found[2]) return undefined;
  return found[1] === "(" ? { labels: namesIn(found[2]) } : { types: namesIn(found[2]) };
}

/**
 * Offers the database's labels, relationship types and property names where the cursor is in a pattern or after a dot.
 * Without a hint of which node it is, a property is offered from every label.
 */
export function completeNames(context: CompletionContext, names: SchemaNames | undefined): CompletionResult | null {
  if (!names) return null;
  const word = context.matchBefore(/[\p{L}\p{N}_]*/u)!;
  const all = blank(context.state.sliceDoc());
  const before = all.slice(0, word.from);
  if ([...context.state.sliceDoc(0, context.pos).matchAll(OPAQUE)].some((m) => m.index + m[0].length === context.pos)) return null;

  const allProperties = unique([...Object.values(names.nodeProperties), ...Object.values(names.relationshipProperties)]);
  let options: string[] | undefined;
  let type = "property";

  const dotted = new RegExp(String.raw`(?<![\p{L}\p{N}_.])(${IDENT})\.$`, "u").exec(before);
  const open = openBracket(before);
  const trimmed = before.trimEnd();
  if (dotted) {
    const owner = bound(all, dotted[1]!);
    options = !owner ? allProperties
      : "labels" in owner ? unique(owner.labels.length ? pick(names.nodeProperties, owner.labels) : Object.values(names.nodeProperties))
      : unique(owner.types.length ? pick(names.relationshipProperties, owner.types) : Object.values(names.relationshipProperties));
  } else if (open && (open.char === "(" || open.char === "[") && /[:|&!]$/.test(trimmed)) {
    options = open.char === "(" ? names.labels : names.relationshipTypes;
    type = open.char === "(" ? "class" : "type";
  } else if (open?.char === "{" && /[{,]$/.test(trimmed) && open.outer && "([".includes(open.outer.char)) {
    const pattern = before.slice(open.outer.at, open.at);
    // A node or relationship pattern, not a map in a function call.
    if (!/[\p{L}\p{N}_]$/u.test(before.slice(0, open.outer.at)) && new RegExp(String.raw`^[(\[]\s*(?:${IDENT}\s*)?(?::[^{]*)?$`, "u").test(pattern)) {
      const given = namesIn(pattern);
      options = unique(open.outer.char === "("
        ? given.length ? pick(names.nodeProperties, given) : Object.values(names.nodeProperties)
        : given.length ? pick(names.relationshipProperties, given) : Object.values(names.relationshipProperties));
    }
  }
  if (!options?.length) return null;
  return { from: word.from, options: options.map((label) => ({ label, apply: written(label), type })), validFor: /^[\p{L}\p{N}_]*$/u };
}
