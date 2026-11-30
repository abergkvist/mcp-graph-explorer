# Say how much of a result was cut

## Intent

A large result is cut, but the model only learns `Truncated: nodes` and the view says the same. The
model should know how much is missing, early enough to ask a better question: filter or aggregate.

## Goals

- Model and view are told how many were shown out of how many.
- The model learns it from `query_cypher`, before the one `show_result` call.
- A cut keeps as many nodes and rows as fit, instead of halving.

**Non-goals:** raising the limits, paging, extra count queries, automatic `LIMIT`.

## Approaches

| Approach | Trade-off |
|---|---|
| **Count what is already fetched (chosen)** | No extra load; above 1,000 rows the total is only a lower bound |
| Read the rest of the stream to count it | Exact rows, but more load and waiting, and rows are not nodes |
| A separate count query | Exact, but the server would have to rewrite arbitrary Cypher |

## Design

**Counts.** Where nodes, relationships or table rows are cut to fit, the result records `shown` and
`total` for each. The total is what was fetched. If the database had more to give (the 1,000-row
cap, or the cap on connecting relationships), the total is marked "at least".

**`query_cypher`** returns at most 100 nodes and 20,000 characters, less than the view takes. When
its answer is cut, or the view would cut it, it says both:

```
You got 100 of at least 612 nodes (the query returned more than 1,000 rows).
show_result would show about 400 of them. Aggregate or filter to see the whole answer.
```

"About", because `context_query` and connecting relationships can change what fits. If the view
would show everything, it says so, so the model does not narrow a query without need.

**`show_result` and `get_view_query`** give the same counts in their summary. The view is already
open then, so the text asks the model to tell the user that the view is partial, not to run it again.
Label and type counts in the summary are of what is shown, and say so.

**The view** replaces `Result truncated: nodes` with for example
`Large result: 400 of at least 612 nodes loaded`. This describes the query's result, so it stays true
after nodes are expanded. Shortened property values are still reported without counts.

**Fitting.** The largest number that fits within the character limit is kept. When both the table and
the graph are large, neither is emptied to spare the other. When the nodes take at most half of the
graph's space and relationships the rest, all nodes stay and relationships are cut.

**Not changed:** the limits themselves, expanding a node and reading the selection.

## Tests

Only what is needed: the counts and the "at least" mark, the fitting (more than half is kept, both
parts survive), and the texts from `query_cypher` and `summarize`.
