import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete";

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
