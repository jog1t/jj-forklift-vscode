# Forklift for VS Code

A thin VS Code integration for [`forklift`](https://github.com/rivet-dev/jj-forklift),
the Jujutsu-native stacked-PR CLI. It renders your owned stack as a tree and
exposes the common forklift actions (submit / sync / merge / get / pr) plus the
`jj` primitives the workflow depends on.

This is a **shell-out-and-render** extension: it runs the existing `forklift`
binary and parses its JSON output. It does not vendor `jj` or touch forklift's
internals.

## Scope

Forklift models a **single linear owned stack** — one PR per change,
bottom-to-top. The view is therefore an ordered ladder (tip on top), not a DAG.
For a general jj history graph / SCM view, use one of the existing jj extensions
(Jujutsu Kaizen, VisualJJ, ukemi, …). This extension only adds the
forklift-specific stacked-PR layer.

## Prerequisites

The extension checks these on activation and degrades gracefully (a guidance
placeholder + notification) if any are missing:

- **jj** installed, repo colocated (`.jj` lives next to `.git`).
- **gh** (GitHub CLI) installed and authenticated (`gh auth login`).
- **forklift** installed:
  `cargo install --git https://github.com/rivet-dev/jj-forklift.git`

## Features

### Stack tree view

A dedicated activity-bar container shows, from tip to base:

- **Suggested next command** — runs `suggested_next_command` from status.
- **Owned changes** — one node per change. Icon reflects `action`
  (`create` / `update` / `unchanged` / `blocked`); description shows the PR ref
  (`#123` or `new`) and action; tooltip carries change/commit ids, base→head
  branches, and any bookmark problem.
- **Frozen dependencies** — upstream PRs owned by others (lock icon, PR state).
- **Problems** — a collapsible section when `status` reports any.

Clicking a submitted change or a frozen dependency opens its PR in the browser
(`forklift pr <n>`). Mutations live in the right-click menu, never on click.

### Commands

Forklift (Command Palette + view menus):

| Command | Runs |
| --- | --- |
| Submit Stack | `forklift submit` |
| Submit Stack (no confirm) | `forklift submit --yes` |
| Sync Stack | `forklift sync` |
| Sync and Submit Stack | `forklift sync --submit` |
| Merge Stack | `forklift merge` (confirms; surfaces merge blockers) |
| Get Stack… | `forklift get <target>` |
| Open Pull Request | `forklift pr [n]` |
| Repair Stack… | `forklift repair <target>` |
| Unfreeze Revision | `forklift unfreeze <target>` |
| Refresh Stack | re-run `forklift status --json` |

jj primitives (stack construction):

| Command | Runs |
| --- | --- |
| jj: New Change | `jj new` |
| jj: Describe Change… | `jj describe [<id>] -m "…"` |
| jj: Edit Change | `jj edit <change_id>` |

Mutating commands run in an integrated **Forklift** terminal so you see live
output and can answer interactive prompts. Read-only `forklift pr` runs
detached.

## Configuration

| Setting | Default | Description |
| --- | --- | --- |
| `forklift.path` | `forklift` | Path to the forklift executable. |
| `forklift.jjPath` | `jj` | Path to the jj executable. |
| `forklift.confirmBeforeMerge` | `true` | Confirm before `forklift merge`. |
| `forklift.autoRefreshOnJjChange` | `true` | Refresh on local jj state changes (debounced). |

## Refresh behaviour

`forklift status` reaches GitHub via `gh`, so the view never auto-refreshes on a
tight timer. It refreshes:

- after any mutating command (debounced),
- on debounced changes to jj's op log (`.jj/repo/op_heads`), when
  `autoRefreshOnJjChange` is enabled,
- on demand via the Refresh button.

## Development

```bash
npm install
npm run compile   # or: npm run watch
```

Press <kbd>F5</kbd> in VS Code to launch an Extension Development Host.

The `forklift status --json` schema this extension parses mirrors the Rust
`StatusReport` struct in `jj-forklift` (`src/workflows/types.rs`). If forklift
adds or renames a field you need, update `src/status.ts` to match — and if a
field is missing from forklift's output entirely, it must be added on the Rust
side first.
