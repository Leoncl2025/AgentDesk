# About ref/
# Source: AgentDesk project kickoff on 2026-07-28; recorded by lianc

This directory stores context that cannot be represented by links, primarily as
plain-text files.

Why it exists
-------------
ADO, Teams, Outlook, and PR links in Reference.md are often inaccessible to
other people or GitHub Copilot. A task cannot be handed off when decision-making
context exists only behind those links. Keep a plain-text copy or summary here
for every piece of information that affects a decision.

What belongs here
-----------------
- Meeting notes and verbal requirements from stand-ups
- Important excerpts from Teams, chat, or email
- Error stacks, reproduction steps, and performance samples
- Research notes and draft tradeoff analysis
- Configuration excerpts and sample data from external systems

What does not belong here
-------------------------
- Binary files or screenshots; store them elsewhere and link from Reference.md
- Credentials such as keys, tokens, or connection strings
- Raw logs larger than 200 KB; keep relevant excerpts and cite the original location

Naming conventions
------------------
<YYYY-MM-DD>-<slug>.txt    Time-specific records, such as 2026-07-28-kickoff-notes.txt
<slug>.txt                 Long-lived notes, such as schema-tradeoff-notes.txt

Formatting conventions
----------------------
1. Use plain text without YAML front matter so Copilot can parse it reliably.
2. Start with "# Source: ..." and include the origin, date, recorder, and participants.
3. Freeze files after writing. For an update, create a new file and append a line
   to the old file, for example: See 2026-08-05-scope-update.txt
