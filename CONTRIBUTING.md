# Contributing to AgentDesk

AgentDesk welcomes focused bug fixes, documentation improvements, and features
that preserve its shared workspace model.

## Development

Requirements:

- Node.js 20 or later
- Git

Set up and run the same validation used in CI:

```bash
npm ci
npm run check
```

Keep pull requests narrow, add tests for behavior changes, and update the README
when a public command or API changes. Do not edit generated files such as
`.agentdesk/index.json`. Regenerate JSON Schema only when the Zod definitions
change.

## Commits and releases

Use Conventional Commit subjects such as `fix: reject cyclic dependencies` or
`feat: add task search filters`. A breaking change must use `!` after the type
or include a `BREAKING CHANGE:` footer.

Release Please derives versions and release notes from these commits. Do not
manually change package versions or create release tags in a feature pull
request.

## Pull requests

Before opening a pull request:

1. Run `npm run check`.
2. Confirm `npm pack --dry-run --ignore-scripts` contains only intended files.
3. Explain user-visible behavior and link related issues.
4. Include tests or explain why the change does not need them.