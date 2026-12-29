# Changelog

## 0.1.18-alsd.4

- Verify native V2 history from message and turn projections when T3 has pruned the corresponding events, including inputs displayed as notifications.
- Keep checking for missing events after the sync checkpoint and reject ambiguous or changed histories.
- Locate the installed T3 service CLI on headless systems when the usual launcher is absent.

## 0.1.18-alsd.3

- Scan, import, and refresh recent project history through a running local T3 Code 0.1.18 server from the CLI or TUI. Applying uses T3’s native operation for the entire project.
- Support the Windows T3 Desktop CLI launcher for live history and project sync.

## 0.1.18-alsd.2

- List, compare, and sync local Codex projects through the running T3 CLI. Sync previews by default and supports directory scoping and optional title alignment.
- Detect historical Codex working-directory changes and report project assignment mismatches.

## 0.1.18-alsd.1

- Support T3 Code 0.1.18 (schema 185) with its pinned persistence runtime and Effect 4.2.2.
- Validate upgrades from schema 164 and preserve CJK and escaped-text search through sync.
- Add opt-in `[T3]` marking of the original Codex title after import in the CLI and TUI.

## 0.1.17-alsd.1

- Support T3 Code 0.1.17 (schema 164) with its pinned persistence runtime.
- Validate the optional CJK search index and block writes to threads with pending handoffs.

## 0.1.16-alsd.1

- Support T3 Code 0.1.14, 0.1.15 and 0.1.16 (schemas 130, 133 and 135) with pinned persistence runtimes.
- Validate the new message search triggers for archived, deleted and departed threads.
- Treat queued settle scripts and scheduled run outcomes as unfinished T3 work.

## 0.1.13-alsd.2

- Update Zod and the test toolchain to address dependency advisories.
- Wait for npm to expose the verified tarball after its registry scan before creating the GitHub release.
- Avoid duplicate Dependabot CI runs and give macOS integration tests more time on hosted runners.

## 0.1.13-alsd.1

- Support T3 Code 0.1.11, 0.1.12 and 0.1.13 (schemas 102, 117 and 119) with separate pinned persistence runtimes.
- Reuse the successful main CI run for the release commit and test the actual npm tarball before publishing.

## 0.1.10-alsd.1

- Support T3 0.1.9 migration 81 and T3 0.1.10 migration 96 with separate pinned official runtimes.
- Preserve citation search text, maintained item counts, and custom project title state during import and sync.
- Validate populated schema upgrades, historical compatibility, read-only live dry-runs, and the installed release artifact.

## 0.1.8-alsd.1

- Support T3 0.1.8 migration 80 using its pinned official persistence runtime.
  Preserve scheduled task thread modes through import, sync and replacement,
  retaining compatibility with earlier supported releases.
- Verify the official upgrade of populated 0.1.7 databases and runtime activity
  for scheduled tasks that continue an existing thread or create a new one.
- Remove unused declarations identified by TypeScript without changing behavior.

## 0.1.7-alsd.3

- Toggle the interactive chooser between workspaces and all conversations ordered
  by recent update with `v`. Retain batch selections, show their count and scroll
  long lists. Enter reviews the highlighted eligible row when none are selected.
- Preserve each conversation's working directory in batches spanning workspaces,
  using its matching destination project without changing Codex project metadata.
- Verify committed imports, syncs and replacements through a fresh SQLite reader.
  Avoid false FTS corruption reports from pre-write connection caches after the
  pinned V2 runtime commits, while retaining detection of genuine index damage.
- Support explicit pause and restoration of an idle packaged Windows T3 Desktop
  in the same user/session. Verify database ownership, process identity and binary
  before a normal window close; refuse forced termination and cross-session SSH
  restoration. Share activity and recovery checks with Linux service maintenance.
- Refuse unsupported Windows homes and database paths before starting native
  ownership inspection, keeping startup checks responsive for unmanaged runtimes.

## 0.1.7-alsd.2

- Probe the native SQLite addon before database-dependent CLI operations and
  before any runtime maintenance. Explain missing or incompatible bindings and
  suggest an explicit npm repair command.
- Report SQLite readiness in `doctor` and `runtime status`, keeping blocked native
  installs diagnosable without an unhandled binding error.
- Verify the installed package with native install scripts blocked before
  approving/rebuilding SQLite and exercising import/sync.

## 0.1.7-alsd.1

- Support T3 0.1.7 migration 79 with the pinned official persistence runtime and
  isolated Effect 4.1.2, retaining earlier supported releases.
- Respect outstanding delegated run-cohort deliveries during activity inspection
  and per-thread write checks, including terminal origin runs.
- Validate populated 0.1.6-to-0.1.7 upgrades and one-time schedule activity.
- Derive packed validation's runtime and migration from the release profile.

- Fix an unsettled-await exit when Codex discovery closes a compressed rollout
  early under stream backpressure.
- Report busy sync targets individually during read-only previews, preserving
  the unfinished-work refusal for real writes.
- Add read-only `rename-plan` to prepare native MCP title calls with the current
  thread identity and title. Application remains through T3's supported MCP tool.
- Allow import, sync and replace dry-runs while T3 is running, using read-only
  SQLite snapshots. Real writes still require T3 to be closed or explicitly paused.
- Remove confirmation requirements for dry-runs and reject incomplete selections
  instead of silently opening the interactive write UI.

## 0.1.6-alsd.1

- Support T3 0.1.6 migration 76 with the pinned official persistence runtime,
  retaining earlier supported releases.
- Preserve project pin/archive state during import, sync and replacement.
- Respect updated FTS triggers that exclude attachment-only placeholder prompts
  without removing their transcript content.
- Refuse service pause and affected thread sync/replace when terminal app-owned
  tasks still have pending or claimed completion deliveries. Historical/native
  tasks without delivery metadata remain idle.
- Batch ledger schema upgrades in one durable transaction and stabilize Windows
  integration checks without retries.

## 0.1.5-alsd.1

- Support T3 0.1.4 and 0.1.5 migration 72 using their pinned official persistence
  runtimes, retaining earlier supported releases.
- Preserve peer-link configuration and thread link-origin metadata during sync.
- Treat waiting environment-link requests and remote tasks with owed stops as
  unfinished work, refusing automatic service pause and affected thread sync/replace.
- Verify message search, recovery backups and the installed package on schema 72.

## 0.1.3-alsd.1

- Support T3 0.1.3 migration 69 with the pinned official persistence runtime,
  retaining compatibility with earlier supported versions.
- Validate optional FTS5 message search and its maintenance triggers; test
  search results after import, sync and replacement.
- Preserve message rowids in SQLite recovery backups so restored search indexes
  continue to reference the correct messages.

## 0.1.2-alsd.1

- Read Codex `.jsonl.zst` rollouts directly, preserving content fingerprints and
  preferring the matching plain rollout when both coexist.
- Validate T3 0.1.2 with the pinned official persistence runtime. It shares
  migration 67 and identical schema DDL with 0.1.1; both releases remain covered.
- Align the npm engine constraint with the documented Node.js 22.21.1+/24+ support.
- Report persisted T3 activity and verified Linux systemd service ownership with
  `runtime status`, including pending runs, approvals, background work and schedules.
- Offer explicit idle-service maintenance through the TUI or `--manage-runtime`.
  Restore the same service after success, cancellation or error; refuse busy,
  unknown or ambiguously managed instances.

## 0.1.1-alsd.1

First release from the maintained `alsd4git/t3-import` fork. Package name:
`@alsdd/t3-import`; executable: `t3-import`. Version numbers follow the latest
supported T3 release plus an independent
fork revision. GitHub releases provide a tarball; npm publication uses the
default `latest` channel.

- Support T3 V1 migrations 40–54 and pinned T3 0.1.0/0.1.1 V2 migrations 62/67.
- Import and sync OpenCode 2.x sessions into T3, preserving native session identity,
  working directory, model and variant.
- Safely adopt linked Codex/OpenCode conversations and sync across working folders.
- Select compatible destination projects in the CLI and TUI, including eligible
  managed scratch folders.
- Explain sync states, conflicts, ignored active turns and source inspection errors.
- Report current bindings, historical V1 identities and verified V2 context handoffs.
- Validate packed installs, synthetic import/sync and idempotency across Windows,
  macOS and Ubuntu on Node 22/24.
- Provide fork documentation and reproducible synthetic TUI captures.

Provider history flows into T3 only. Unknown database schemas fail closed. Existing
upstream PR branches remain unchanged; this release does not merge or rewrite them.
