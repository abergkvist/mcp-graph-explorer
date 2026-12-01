# Keyword Completion Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Cypher editors in the view suggest keywords while the user types.

**Architecture:** A pure `CompletionSource` in its own file decides what to offer and where; `CodeEditor` wires it to `autocompletion()` and themes the list.

**Tech Stack:** TypeScript, CodeMirror 6 (`@codemirror/autocomplete`, already a dependency), vitest.

**Spec:** `docs/superpowers/specs/2026-12-01-keyword-completion-design.md`

## Global Constraints

- Branch `feat/keyword-completion`, from `main` (already created).
- No new dependencies, nothing from the server or database.
- Code, comments and docs in English. Only necessary tests.
- Commit messages end with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.

## Review Focus

1. A short variable at the end of a line (`RETURN n`, then Enter): no list, so Enter inserts a line. Typing offers keywords from two letters; Ctrl+Space from none.
2. Letters that are not the start of a keyword (`mc`): nothing is offered, no fuzzy matching.
3. Text inside an unclosed string or `/* */` comment, which the highlighting mode does not recognise: nothing is offered.
4. A second type in a relationship pattern (`[:KNOWS|li`): nothing is offered.
5. A string or comment earlier in the query that holds quotes (`// don't`): suggestions still work after it.

All five are pinned by the test in Task 1.

---

### Task 1: Keyword completion

**Files:**
- Create: `packages/view/src/completion.ts`
- Create: `packages/view/test/completion.test.ts`
- Modify: `packages/view/src/components/code-editor.tsx`
- Modify: `README.md:141` (the **Cypher** bullet)

**Interfaces:**
- Produces: `completeKeyword(context: CompletionContext): CompletionResult | null` exported from `completion.ts`.

- [ ] **Step 1: Write the failing test** in `packages/view/test/completion.test.ts`

```ts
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
```

- [ ] **Step 2: Run it and see it fail**

Run: `pnpm vitest run packages/view/test/completion.test.ts`
Expected: FAIL, cannot resolve `../src/completion.ts`

- [ ] **Step 3: Implement `completeKeyword` in `packages/view/src/completion.ts`**

The words:

```
MATCH OPTIONAL WHERE RETURN WITH AS DISTINCT ORDER BY ASC ASCENDING DESC DESCENDING SKIP LIMIT
UNWIND UNION ALL CALL YIELD CREATE MERGE SET REMOVE DELETE DETACH FOREACH ON
AND OR XOR NOT IN IS NULL TRUE FALSE STARTS ENDS CONTAINS EXISTS CASE WHEN THEN ELSE END
```

- The word is `context.matchBefore(/\w*/)`. Return `null` if it is shorter than 2 and `!context.explicit`, or is already a whole keyword (any case).
- Return `null` if the text before the word ends with one of `: . $ | & !`.
- Strings and comments: do not use the syntax tree (the legacy mode misses unclosed strings, block comments and backticks). Match this against the text up to the cursor and return `null` if a match ends at the cursor:
  `/\/\/.*|\/\*[\s\S]*?(?:\*\/|$)|'(?:\\.|[^'\\])*(?:'|$)|"(?:\\.|[^"\\])*(?:"|$)|`[^`]*(?:`|$)/g`
- Options are the words with the typed prefix (case-insensitive), `type: "keyword"`; `null` if none. Return `from: word.from` and `filter: false`, without `validFor`, so each keystroke asks again.

- [ ] **Step 4: Run the test**

Run: `pnpm vitest run packages/view/test/completion.test.ts`
Expected: PASS

- [ ] **Step 5: Wire it into `code-editor.tsx`**

- Extensions: `autocompletion({ override: [completeKeyword], icons: false })` (it binds Enter, Escape, arrows and Ctrl+Space itself), and `{ key: "Tab", run: acceptCompletion }` first in the existing `keymap.of`.
- In `chrome`: `.cm-tooltip` gets `var(--background)`, `var(--foreground)` and a `var(--border)` border; `.cm-tooltip-autocomplete > ul > li[aria-selected]` gets `var(--accent)` and `var(--accent-foreground)`.

- [ ] **Step 6: Add to the Cypher bullet in `README.md`**, after the sentence about Run and Reset:
`The editor suggests keywords as you type; Enter or Tab accepts.`

- [ ] **Step 7: Verify**

Run: `pnpm test && pnpm typecheck`
Expected: both succeed.

Then `pnpm --filter @mcp-graph-explorer/view dev`, open `?demo=graph` and `?demo=graph&theme=dark`, open Cypher and check: the list shows and is readable in both themes and in both editors, Enter and Tab accept, Escape closes, Enter after `RETURN n` inserts a line, ⌘↵ still runs.

- [ ] **Step 8: Commit**

```bash
git add packages/view/src packages/view/test/completion.test.ts README.md
git commit -m "feat: suggest Cypher keywords in the editor"
```
