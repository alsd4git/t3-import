# t3-import

[![CI](https://github.com/alsd4git/t3-import/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/alsd4git/t3-import/actions/workflows/ci.yml)
[![npm](https://img.shields.io/npm/v/%40alsdd%2Ft3-import)](https://www.npmjs.com/package/@alsdd/t3-import)
[![Release](https://img.shields.io/github/v/release/alsd4git/t3-import)](https://github.com/alsd4git/t3-import/releases)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

Import and sync local **Codex, Claude Code, and OpenCode** conversations into
[T3 Code](https://github.com/pingdotgg/t3code), with native session bindings for
continuation, interactive previews, and verified backups.

Maintained fork by [alsd4git](https://github.com/alsd4git), based on
[CarlosGtrz/t3-import](https://github.com/CarlosGtrz/t3-import). This repository's
`main` is the development and release base. Existing upstream pull requests stay
open on their original branches. This is an independent tool, unaffiliated with
T3 Code or its providers.

## Demo

![Synthetic OpenCode import preview through source, selection, destination and review](assets/fork-demo.gif)

These captures use the actual TUI with synthetic conversations and an isolated
target. They stop at review before writing history.
[Reproduce the demo](docs/demo.md).

## Install

The fork package is named `@alsdd/t3-import`; the command remains `t3-import`.
Install the scoped npm package, or use the pinned GitHub release tarball below.
The upstream `@carlosgtrz/t3-import` package does not contain this fork's features.

```sh
npm i -g @alsdd/t3-import --allow-scripts=better-sqlite3
t3-import --version
```

For a pinned GitHub release without the npm registry:

```sh
npm i -g --allow-scripts=better-sqlite3 https://github.com/alsd4git/t3-import/releases/download/v0.1.18-alsd.3/alsdd-t3-import-0.1.18-alsd.3.tgz
```

Versions follow `<T3 version>-alsd.<revision>`. `0.1.18-alsd.3` targets T3 0.1.18
and retains the earlier compatibility shown below. npm installs the default
`latest` channel; no `@next` suffix is required.

The script approval allows the native SQLite dependency to install with recent
npm versions. Older npm versions may report the option as unknown; their normal
install-script behavior still applies.

## Compatibility

| T3 database | Supported migrations | Sources |
| --- | --- | --- |
| V1 | 40–54 | Codex, Claude Code |
| T3 0.1.0 / Orchestrator V2 | 62 | Codex, Claude Code, OpenCode |
| T3 0.1.1–0.1.2 / Orchestrator V2 | 67 | Codex, Claude Code, OpenCode |
| T3 0.1.3 / Orchestrator V2 | 69 | Codex, Claude Code, OpenCode |
| T3 0.1.4–0.1.5 / Orchestrator V2 | 72 | Codex, Claude Code, OpenCode |
| T3 0.1.6 / Orchestrator V2 | 76 | Codex, Claude Code, OpenCode |
| T3 0.1.7 / Orchestrator V2 | 79 | Codex, Claude Code, OpenCode |
| T3 0.1.8 / Orchestrator V2 | 80 | Codex, Claude Code, OpenCode |
| T3 0.1.9 / Orchestrator V2 | 81 | Codex, Claude Code, OpenCode |
| T3 0.1.10 / Orchestrator V2 | 96 | Codex, Claude Code, OpenCode |
| T3 0.1.11 / Orchestrator V2 | 102 | Codex, Claude Code, OpenCode |
| T3 0.1.12 / Orchestrator V2 | 117 | Codex, Claude Code, OpenCode |
| T3 0.1.13 / Orchestrator V2 | 119 | Codex, Claude Code, OpenCode |
| T3 0.1.14 / Orchestrator V2 | 130 | Codex, Claude Code, OpenCode |
| T3 0.1.15 / Orchestrator V2 | 133 | Codex, Claude Code, OpenCode |
| T3 0.1.16 / Orchestrator V2 | 135 | Codex, Claude Code, OpenCode |
| T3 0.1.17 / Orchestrator V2 | 164 | Codex, Claude Code, OpenCode |
| T3 0.1.18 / Orchestrator V2 | 185 | Codex, Claude Code, OpenCode |

Use **Node.js 22.21.1+ or 24+**. Unknown schemas, including intermediate V2
migrations, are refused. T3 owns database upgrades; the importer never migrates
your installation. OpenCode requires its 2.x SQLite session format.

Codex discovery and import read both `.jsonl` and Zstandard `.jsonl.zst`
rollouts directly. If both forms coexist, the plain rollout takes precedence.

History sync goes **from the provider into T3**. It is an explicit operation,
without a background watcher or reverse transcript writer. Continuing a bound
session from T3 uses the provider's native session. Titles remain separate from
transcript sync. See [compatibility and validation](docs/compatibility.md).

`t3-import runtime status` reports persisted activity and the verified runtime
owner. The interactive importer can pause an idle Linux systemd service or
packaged Windows T3 Desktop in the same user/session, and restore it on exit.
Scripts can opt in with
`--manage-runtime`. See [runtime maintenance](docs/runtime-maintenance.md).

## Sync Codex projects with T3 open

Use the local Codex Desktop catalog in `CODEX_HOME` (default `~/.codex`).
Scope the operation to an existing directory and its descendants with
`--under`. Omitting it selects **all local projects**.

```sh
t3-import projects list --source codex
t3-import projects diff --under "$HOME/projects/Personal" --rename
t3-import projects sync --under "$HOME/projects/Personal" --dry-run
t3-import projects sync --under "$HOME/projects/Personal" --apply
```

Sync previews by default. Add `--rename` to both preview and apply to align
existing titles, including emoji. Otherwise existing titles are preserved.
Use `--json` for IDs, paths, current titles and conversation cwd warnings.
The report separates historical directory changes (`moves`) from current
assignment conflicts (`mismatches`). Discovery checks the latest rollout
directory when the desktop index is missing, older than the file, or differs
from the header. A missing rollout falls back to the indexed thread directory.
Assignments never redirect a conversation or move files.

Only an exact canonical project root counts as a match. Tracked subfolders
can become standalone projects. Archived matches are skipped. Missing folders,
ambiguous roots, unsupported titles and projects without exactly one root block
the batch. No project is removed or unarchived.

Applying changes requires a running local T3 with a CLI supporting
`t3 project add` and `t3 project rename` in `~/.t3/bin` or on PATH.
Select another local instance with `--t3-home`. The CLI applies each change
individually and the importer verifies it against a fresh read-only snapshot.
If interrupted, rerun the diff before retrying. Completed changes remain in T3.
Project sync never edits the database directly or resets the desktop cache.

## Live history with T3 open

Run `t3-import` and press **l** on the running-server screen. Choose a
registered project, press Enter to review its path and sources, then **y**
to apply. Esc goes back. The CLI offers the same project-wide operation.

```sh
t3-import live --json
t3-import live --workspace "/path/to/project" --dry-run
t3-import live --workspace "/path/to/project" --apply
```

The default is a native scan. Applying requires a single exact project root.
T3 imports new sessions and refreshes eligible previous native imports in one
operation. **Every supported provider in the project is included.** The scan
count describes discovered sessions, not guaranteed changes. The TUI rescans
before applying and rejects changed selections. Truncated scans block writes.

Live mode targets a local loopback T3 0.1.18 server (migration 185). Use
`--t3-home` to select an instance. A compatible T3 CLI issues a five-minute
session for each operation, including previews. The importer uses T3's RPC
and read-only snapshots, without pausing T3, writing SQLite directly,
changing the external ledger, creating an importer backup or clearing caches.

T3 considers recent sessions (30 days), processes up to 100 transcripts per
operation and retains up to 200 messages per session. It may recreate deleted
imports. Threads continued in T3 may diverge and be skipped. Native imports
use T3's own directory matching and identities. Existing offline imports do
not automatically become native imports. Check `links` before switching.
The result separates newly imported threads from existing native threads
whose message count or latest update changed during the operation. Other
concurrent activity can affect this observation. Exit code 7 reports skips.
After an interrupted RPC, inspect T3 before retrying.

## Offline import and sync

Close T3 before writing imported, synced, or replacement history. Read-only
commands and explicit `--dry-run` selections work with T3 open. Every offline history write creates a
verified database backup. Keep that backup and back up the external import ledger
separately when needed. See [storage and recovery](docs/usage.md#safety-and-storage).

Running `t3-import` opens the interactive flow. Choose a source and working folder,
review each conversation's status, select imports or safe updates, and confirm.
New imports offer compatible destination projects while preserving the source cwd.
Native "No project" is available only for eligible T3 scratch folders.

Press **v** in the workspace/conversation chooser to switch to all conversations,
ordered by most recent update, or return to workspace selection. The list scrolls
with the highlighted row and retains batch selections when changing views.
**Enter** reviews the highlighted eligible conversation when none are selected;
**Space** selects conversations for a batch. The selected count is always shown.
Batches spanning workspaces keep each source directory and use its matching T3
project. Select a single workspace when choosing a specific compatible project.

[View a static screenshot of the conversation selector](assets/fork-demo.png).

```sh
t3-import                               # interactive import and sync
t3-import import --source opencode      # start with OpenCode
t3-import sync --source codex            # focused interactive sync
t3-import sync --source codex --all --dry-run --summary
t3-import sync --source codex --all --yes --summary
t3-import links --json                  # read-only identity report
```

`links` distinguishes current bindings, retained V1 identities and verified V2
context handoffs. It does not compare transcripts, rename threads, or establish
identity from similar titles. It can run while T3 is open, with provisional results.

For an explicit resumable Codex import, add `--mark-source-title` to prefix the
original Codex name with `[T3]` after a successful import. Preview with
`--dry-run` and run the write with Codex Desktop closed and the source thread
idle. The CLI uses Codex's native rename, reports its result separately, and
leaves the imported T3 title as it was. A subsequent sync ignores changes that
only add or remove the marker.
In the TUI, press **m** on the import review screen to preview and enable the
marker before confirming with **Enter**.

For a title change with T3 open, `rename-plan --thread T3_THREAD_ID --title
"New title" --json` prepares the native `t3_thread_update` MCP call and its
expected identity/title. It does not apply the rename. See
[native title updates](docs/native-titles.md) for the agent/skill workflow.

The TUI explains pending additions, active turns, conflicts and unavailable
sources. Safe sync appends settled history only after verifying the existing
transcript prefix. Divergent or ambiguous histories need review. Exit code `7`
reports skipped reconciliation cases, even when other updates in the batch succeed.

## Documentation

- [Commands, destinations, safety and storage](docs/usage.md)
- [Compatibility, pinned runtimes and vendoring](docs/compatibility.md)
- [OpenCode and T3 0.1.1 validation](docs/v011-opencode-validation.md)
- [Native continuation test and its limits](docs/continuation-validation-2026-10-22.md)
- [Packed install and CI checks](docs/package-validation.md)
- [Fork history and release process](docs/fork-maintenance.md)
- [Changelog](CHANGELOG.md)

Optional title normalization can consume `links` evidence. The personal
[`codex-thread-normalizer` skill](https://github.com/alsd4git/my-skills/tree/main/skills/codex-thread-normalizer)
is maintained separately and is not required to use the importer.

## Development

To build from source:

```sh
git clone https://github.com/alsd4git/t3-import.git
cd t3-import
npm ci
npm run build
node dist/cli.js
```

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run package:check
```

CI checks Node 22/24 on Windows, macOS and Ubuntu. The package check installs a
tarball with independent dependencies, imports a synthetic conversation, appends
a turn, and verifies that repeated sync is a no-op. Additional pinned-runtime
checks and regeneration commands are described in the
[compatibility guide](docs/compatibility.md).

## Credits and license

Originally created by CarlosGtrz; fork maintenance and extensions by Alessandro
Digilio and contributors. Licensed under [MIT](LICENSE). Bundled T3 runtimes retain
their licenses, source references and third-party notices under `vendor/`.
