Design decisions live here, one file per decision:

    D-001-<slug>.md     e.g. D-001-index-rebuild-strategy.md

This file is .txt on purpose. Anything ending in .md inside designs/ is parsed as a
real design document, so a placeholder .md would show up in the Design tab and in
derived.designs as a draft decision that does not exist.

Front matter every design file needs:

    ---
    doc: design
    id: D-001
    taskId: T-XXXX
    title: Short statement of what was decided
    state: draft          # draft | in-review | accepted | superseded | rejected
    supersedes: null      # or D-000 when this replaces an earlier decision
    decision: One sentence - the decision itself, not the reasoning
    alternatives: []
    updated: YYYY-MM-DD
    authors: [you]
    ---

Body follows ADR style: context -> options -> decision -> consequences -> blast radius.

When a decision is replaced, set the old file's state to superseded and KEEP it.
Historical decisions are the best context you can hand an AI.
