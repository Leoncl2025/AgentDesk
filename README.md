```
+---------------------------------------------------------+
|                             _   _____            _      |
|       /\                   | | |  __ \          | |     |
|      /  \   __ _  ___ _ __ | |_| |  | | ___  ___| | __  |
|     / /\ \ / _` |/ _ \ '_ \| __| |  | |/ _ \/ __| |/ /  |
|    / ____ \ (_| |  __/ | | | |_| |__| |  __/\__ \   <   |
|   /_/    \_\__, |\___|_| |_|\__|_____/ \___||___/_|\_\  |
|             __/ |                                       |
|            |___/                                        |
|  where engineers and agents work in a shared workspace  |
+---------------------------------------------------------+
```

# AgentDesk Core

AgentDesk is a shared project notebook co-authored by developers and coding
agents. Its pages are ordinary Markdown and JSON files committed to Git, so
people can read the work as documentation while agents and tools can understand
the same work as structured data.

There is no separate agent memory, hidden database, or UI-only state. A
developer can write a requirement, an agent can turn it into a plan, and either
can review or continue the other's work from the same files and history.

AgentDesk Core makes that notebook executable. It provides the conventions,
schemas, templates, and headless CLI required to create, validate, index,
update, search, and hand off workspace data.

## One Notebook, Shared Context

```text
Developer  <---->  Markdown + JSON in Git  <---->  Coding agent
                            |
                            +---->  AgentDesk Core
                                   templates | schemas | CLI | index
```

- **Human-readable:** requirements, plans, decisions, checklists, and references
  remain useful as normal project documentation.
- **Machine-readable:** structured front matter, `task.json`, and JSON Schema
  give agents and automation an explicit contract.
- **Shared workspace:** humans, agents, scripts, and optional visual clients all
  work with the same files.
- **Continuity by default:** the next developer or agent can resume from Git
  without reconstructing context from chat history.

## Responsibilities

AgentDesk Core owns:

- Workspace conventions, task templates, and Copilot instructions
- Zod schemas, generated JSON Schema, and TypeScript types
- Front matter parsing and workspace validation
- Task hierarchy, dependency graphs, progress rollups, and scheduling rules
- Atomic writers, derived indexes, search, security scanning, and scope checks
- A headless CLI for workspace and task operations

Core computes graph data but does not render it. Browser interfaces, React
components, HTTP or SSE servers, visual graph layouts, and Git review UI belong
in a separate visual client.

## Requirements

- Node.js 20 or later
- Git

## One-Command Bootstrap

Bootstrap the current repository without installing AgentDesk globally:

```bash
npx --yes --package @agentdesk/core@latest agentdesk init --root .
```

`npx` downloads the CLI into the npm cache, runs it once, and creates the
workspace configuration, JSON Schema, task templates, Copilot instructions,
and `tasks/` directory. The generated `.github/copilot-instructions.md` teaches
compatible coding agents how to read and write the AgentDesk file format.

You can give a terminal-enabled coding agent this prompt:

```text
Bootstrap this repository as an AgentDesk workspace using @agentdesk/core from
npm. Run `npx --yes --package @agentdesk/core@latest agentdesk init --root .`,
then read .github/copilot-instructions.md, create the requested task with the
AgentDesk CLI, and run `npx agentdesk validate --root .`.
```

For reproducible automation, replace `latest` with an exact version such as
`0.1.0`.

## Installation

Global installation is optional:

```bash
npm install --global @agentdesk/core
```

## Quick Start

Create a workspace and its first task:

```bash
agentdesk init --root ./my-workspace
agentdesk new "First task" --level epic --root ./my-workspace
```

Validate, format-check, and generate a Copilot handoff:

```bash
agentdesk validate --root ./my-workspace
agentdesk fmt --check --root ./my-workspace
agentdesk handoff T-0001 --root ./my-workspace
```

Run `agentdesk help` for the full command list, including indexing, task
updates, context generation, archiving, scope validation, and security scans.
All commands are headless and suitable for local scripts or CI.

## Workspace Model

The shared notebook lives entirely in the repository:

```text
.agentdesk/config.json         Machine-readable workspace policy
.agentdesk/jobs/               Versioned job queue and audit trail
tasks/<task-id>-<slug>/        Human- and machine-readable task notebook
templates/task/                Template used to create notebook entries
```

`.agentdesk/index.json` is derived from the source files. It can always be
rebuilt and should not be edited or committed.

## Public API

```ts
import {
  buildGraph,
  buildIndex,
  loadWorkspace,
  patchTask,
  renderAllSchemas,
  writeIndex,
} from "@agentdesk/core";
```

Consumers should import from the package root. Imports from `dist/*` or source
paths are not part of the public contract.

## Versioned Assets

The published package includes:

- `templates/task/`
- `.github/copilot-instructions.md`
- `.agentdesk/schema/*.schema.json`
- The `renderAllSchemas()` API for schemas generated from Zod

Static schemas are available through package subpaths such as
`@agentdesk/core/schema/task.schema.json`. Breaking changes to the protocol,
templates, or schemas require a major version update.

## Development

```bash
npm install
npm run typecheck
npm test
npm run schema:gen -- --check
npm run build
npm pack --dry-run --ignore-scripts
```

Run the complete validation pipeline with:

```bash
npm run check
```

## Repository Layout

```text
src/                    Protocol, parser, graph, writers, indexer, and CLI
scripts/                Schema generation and workspace validation
templates/task/         Default task template
.agentdesk/schema/      Versioned JSON Schema files
test/                   Core behavior tests
```
