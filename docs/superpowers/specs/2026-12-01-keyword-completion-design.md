# Keyword completion in the Cypher editor

## Intent

Writing a query in the view is quicker, and nicer, when the editor suggests Cypher keywords.

## Goals

- Typing the start of a keyword (`opt`) offers it in upper case (`OPTIONAL`). Ctrl+Space asks for it.
- Both editors, query and context query, have it.
- The list follows the light and dark theme.

**Non-goals:** anything from the database (labels, relationship types, properties), functions,
variables, snippets.

## Approaches

| Approach | Trade-off |
|---|---|
| **`@codemirror/autocomplete` with an own keyword list (chosen)** | No new dependency; the list is ours to keep |
| The word list of the legacy Cypher mode | Not exported, and full of administration words such as `GRANT` |
| Also labels and relationship types | More useful, but needs data from the server or the result; left for later |

## Design

**Words.** The keywords of everyday queries, reading and writing: `MATCH`, `OPTIONAL`, `WHERE`,
`RETURN`, `WITH`, `ORDER`, `DETACH`, `DELETE` and the like. No administration commands.

**When.** While typing a word, and on Ctrl+Space. Not inside strings, comments or backticked names,
not after `:`, `.` or `$`, and not when the word is already the whole keyword, so that Enter then
inserts a line as usual.

**Keys.** Enter and Tab accept, arrows choose, Escape closes. With no list open, Tab moves focus as
before, and Mod-Enter still runs the query.

## Tests

Only what is needed: where suggestions are offered and where they are not.
