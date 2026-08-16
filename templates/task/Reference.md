---
doc: reference
taskId: "{{taskId}}"
updated: "{{today}}"
authors: ["{{owner}}"]
links: []
# Copy this shape when you add a real link - keep it commented out until then,
# a placeholder link is a dead link that follows the task around.
#  - id: L-001
#    kind: ado          # ado | pr | code | teams | outlook | doc | design | dashboard | other
#    title: "AB#123456 Short description"
#    url: https://dev.azure.com/org/project/_workitems/edit/123456
#    note: main work item
#    pinned: true       # pinned links also appear on the board card, max 3
#    state: todo        # todo | active | merged | abandoned | closed
---

# {{taskId}} — Reference Index

> This file is the **single owner of links**. The app reads the `links` array in the front
> matter above; the body below is the human-readable grouping.
> **Add new links to the front matter too**, otherwise they will not show up in the UI.
>
> Context that cannot be expressed as a link belongs in [`ref/`](ref/) as `.txt` files.

## 1. Azure DevOps

## 2. Communication

> Teams / Outlook links are often inaccessible to teammates and to Copilot.
> Anything that affects a decision must also be captured as `ref/<date>-<slug>.txt`.

## 3. Code and pull requests

## 4. Technical references
