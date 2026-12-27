#!/usr/bin/env node
import { Command, Option } from "commander";
import { render } from "ink";
import React from "react";
import { createInterface } from "node:readline/promises";
import { existsSync, readdirSync } from "node:fs";
import { stdin as input, stdout as output } from "node:process";
import { z } from "zod";
import { readCodexProjects } from "./sources/codexProjects.js";
import { syncProjects } from "./target/projects.js";
import { liveHistory, liveSummary } from "./target/live.js";
import { ImportTui } from "./tui.js";
import { ImporterError, safetyError, usageError } from "./core/errors.js";
import { assertSQLiteDependency, inspectSQLiteDependency } from "./core/sqlite.js";
import { validateDestinationOptions } from "./target/destination.js";
import type { ImportRunResult, ReplaceRunResult, SourceName, SourceSummary, SyncRunResult } from "./core/types.js";
import { sourceNames } from "./core/providers.js";
import { inspectLinkedThreads } from "./target/reconciliation.js";
import { prepareTitlePlan } from "./target/titlePlan.js";
import { disposeSourceAdapters, sourceAdapter } from "./sources/index.js";
import { markCodexImportTitles, previewCodexImportTitles } from "./sources/codexTitle.js";
import { resolveTargetPaths, type TargetOverrides } from "./target/config.js";
import { IMPORTER_VERSION, importConversations } from "./target/importer.js";
import { openTargetReadSnapshot, validateTargetDatabase } from "./target/schema.js";
import { inspectConversationSync, syncConversations } from "./target/sync.js";
import { syncAllLinkedConversations } from "./target/syncAll.js";
import { replaceConversations } from "./target/replace.js";
import { discoverT3CacheProfiles, formatCacheResetResult, resetT3RebuildableCache } from "./target/cache.js";
import { inspectRuntimeStatus, pauseIdleRuntime, type RuntimeMaintenance } from "./target/runtimeControl.js";

const sourceSchema = z.enum(sourceNames);
const program = new Command();
let maintenance: RuntimeMaintenance | undefined;
let maintenancePromise: Promise<RuntimeMaintenance | undefined> | undefined;
let activeTui: ReturnType<typeof render> | undefined;
let activeOperation: Promise<void> | undefined;
let interrupted: NodeJS.Signals | undefined;
let pendingJson: unknown;
let handlingSignals = false;
function interrupt(signal: NodeJS.Signals): void {
  interrupted = signal;
  console.error("Finishing the current operation and restoring T3 before exiting…");
  activeTui?.unmount();
}
const onInterrupt = () => interrupt("SIGINT");
const onTerminate = () => interrupt("SIGTERM");
async function pauseRuntime(paths: ReturnType<typeof resolveTargetPaths>): Promise<string | undefined> {
  if (!handlingSignals) {
    process.on("SIGINT", onInterrupt);
    process.on("SIGTERM", onTerminate);
    handlingSignals = true;
  }
  maintenancePromise ??= pauseIdleRuntime(paths);
  try { maintenance = await maintenancePromise; }
  catch (cause) { maintenancePromise = undefined; throw cause; }
  if (interrupted) throw safetyError("Maintenance interrupted; restoring the original service.");
  return maintenance?.label;
}
async function prepareRuntime(paths: ReturnType<typeof resolveTargetPaths>, dryRun = false): Promise<void> {
  if (program.opts<{ manageRuntime?: boolean }>().manageRuntime && !dryRun) await pauseRuntime(paths);
}
async function runTui(props: React.ComponentProps<typeof ImportTui>): Promise<void> {
  await prepareRuntime(props.paths);
  activeTui = render(React.createElement(ImportTui, {
    ...props,
    ...(maintenance ? { initialManagedService: maintenance.label } : {}),
    onPauseRuntime: () => pauseRuntime(props.paths),
    onOperation: (operation) => { activeOperation = operation; },
  }));
  try { await activeTui.waitUntilExit(); }
  finally { activeTui = undefined; }
}

function collect(value: string, previous: string[]): string[] { return [...previous, value]; }
function globalOverrides(): TargetOverrides {
  const values = program.opts<{ t3Home?: string; db?: string; attachmentsDir?: string; providerInstance?: string }>();
  return { ...(values.t3Home ? { t3Home: values.t3Home } : {}), ...(values.db ? { dbPath: values.db } : {}), ...(values.attachmentsDir ? { attachmentsDir: values.attachmentsDir } : {}), ...(values.providerInstance ? { providerInstance: values.providerInstance } : {}) };
}
function isJson(): boolean { return Boolean(program.opts<{ json?: boolean }>().json); }
function shouldResetCache(): boolean { return program.opts<{ cacheReset?: boolean }>().cacheReset !== false; }
function print(value: unknown): void {
  if (isJson() && maintenancePromise) { pendingJson = value; return; }
  console.log(isJson() ? JSON.stringify(value) : typeof value === "string" ? value : JSON.stringify(value, null, 2));
}
function printSync(result: SyncRunResult, summary?: boolean): void {
  if (!summary || isJson()) { print(result); return; }
  const updated = result.results.filter((item) => item.status === "synced" || item.status === "dry-run");
  const current = result.results.filter((item) => item.status === "up-to-date");
  const skipped = result.results.filter((item) => !updated.includes(item) && !current.includes(item));
  const turns = updated.reduce((sum, item) => sum + item.turnsAdded, 0);
  console.log(`${result.status}: ${turns} new turns; ${current.length} current threads; ${skipped.length} skipped.`);
  for (const item of [...updated, ...skipped]) console.log(`${item.status}\t${item.title}${item.turnsAdded ? ` (+${item.turnsAdded} turns)` : ""}`);
  if (result.backup) console.log(`Backup: ${result.backup}`);
  for (const warning of result.warnings) console.log(`Warning: ${warning}`);
  if (skipped.length) console.log("Skipped histories were preserved. Exit code 7 means some linked threads need review.");
}
function parseSince(value?: string): Date | undefined {
  if (!value) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.valueOf())) throw usageError(`Invalid ISO date: ${value}`);
  return parsed;
}
function sourceName(value: string): SourceName { return sourceSchema.parse(value); }

async function confirmImport(count: number): Promise<boolean> {
  const prompt = createInterface({ input, output });
  try { return /^(y|yes)$/iu.test((await prompt.question(`Import ${count} conversation${count === 1 ? "" : "s"} into T3? [y/N] `)).trim()); }
  finally { prompt.close(); }
}

async function confirmSync(count: number): Promise<boolean> {
  const prompt = createInterface({ input, output });
  try { return /^(y|yes)$/iu.test((await prompt.question(`Synchronize ${count} conversation${count === 1 ? "" : "s"} with T3? [y/N] `)).trim()); }
  finally { prompt.close(); }
}

async function confirmReplace(count: number): Promise<boolean> {
  const prompt = createInterface({ input, output });
  try { return /^(y|yes)$/iu.test((await prompt.question(`Replace ${count} canonical T3 task${count === 1 ? "" : "s"}? The old tasks will be soft-deleted. [y/N] `)).trim()); }
  finally { prompt.close(); }
}

async function confirmCacheReset(): Promise<boolean> {
  const prompt = createInterface({ input, output });
  try { return /^(y|yes)$/iu.test((await prompt.question("Reset T3's rebuildable IndexedDB cache? A verified backup will be created. [y/N] ")).trim()); }
  finally { prompt.close(); }
}

async function attachCacheReset<T extends ImportRunResult | SyncRunResult | ReplaceRunResult>(
  result: T,
  paths: ReturnType<typeof resolveTargetPaths>,
  changed: boolean,
): Promise<T> {
  if (!changed || !shouldResetCache()) return result;
  try {
    result.cache = await resetT3RebuildableCache(paths);
    result.warnings.push(...result.cache.warnings);
  } catch (error) {
    result.warnings.push(`T3 data was updated, but its IndexedDB cache could not be reset: ${error instanceof Error ? error.message : String(error)}`);
  }
  return result;
}

program
  .name("t3-import")
  .description("Import, synchronize, and replace Codex, Claude Code, and OpenCode conversations in T3 Code")
  .version(IMPORTER_VERSION)
  .option("--t3-home <path>", "T3 home directory")
  .option("--db <path>", "T3 database path (state.sqlite or statev2.sqlite)")
  .option("--attachments-dir <path>", "T3 attachments directory")
  .option("--provider-instance <id>", "T3 provider instance")
  .option("--json", "write machine-readable JSON to stdout")
  .option("--no-color", "disable color output")
  .option("--no-cache-reset", "keep T3's existing IndexedDB cache after writes")
  .option("--manage-runtime", "pause a verified idle T3 runtime and restore it on exit")
  .hook("preAction", (_command, action) => {
    const projectCommand = action.parent?.name() === "projects";
    const supported = action === program || (!projectCommand && ["import", "sync", "replace"].includes(action.name()))
      || (action.name() === "reset" && action.parent?.name() === "cache");
    if (program.opts<{ manageRuntime?: boolean }>().manageRuntime && !supported) throw usageError("--manage-runtime is only available for import, sync, replace, and cache reset.");
    const needsSQLite = projectCommand || supported || ["links", "rename-plan", "live"].includes(action.name())
      || (["list", "show"].includes(action.name()) && action.opts<{ source?: string }>().source === "opencode");
    if (needsSQLite) assertSQLiteDependency();
  })
  .action(async () => {
    const paths = resolveTargetPaths(globalOverrides());
    const provider = globalOverrides().providerInstance;
    await runTui({ paths, resetCache: shouldResetCache(), ...(provider ? { initialProvider: provider } : {}) });
  });

program.command("live")
  .description("Scan or import and refresh recent project history through running T3 (all native providers)")
  .option("--workspace <directory>", "exact registered project root")
  .option("--dry-run", "scan only (default)")
  .addOption(new Option("--apply", "import and refresh this entire project, including eligible deleted imports").conflicts("dryRun"))
  .action(async (options: { workspace?: string; apply?: boolean }) => {
    const overrides = globalOverrides();
    if (overrides.dbPath || overrides.providerInstance || overrides.attachmentsDir) throw usageError("Live history accepts --t3-home only for target selection.");
    if (options.apply && !options.workspace?.trim()) throw usageError("--apply requires --workspace.");
    const report = await liveHistory(resolveTargetPaths(overrides), options.workspace, options.apply);
    if (isJson()) print({ schemaVersion: 1, ...report });
    else {
      console.log(report.warning);
      for (const project of report.projects) console.log(`${project.title}\t${project.path}\t${project.sources.join(", ")} · ${project.threadCount} sessions`);
      if (report.truncated) console.log("Scan truncated. Live writes are blocked.");
      if ("result" in report) console.log(liveSummary(report.result));
      else console.log(`${report.projects.length} projects (preview only)`);
    }
    if ("result" in report && report.result.skippedCount) process.exitCode = 7;
  });

const projects = program.command("projects").description("Compare local Codex projects with T3 and register folders through the running T3 CLI");
for (const mode of ["list", "diff", "sync"] as const) {
  const command = projects.command(mode)
    .description({ list: "List local Codex projects", diff: "Preview project changes", sync: "Preview or apply project changes" }[mode])
    .addOption(new Option("--source <source>", "project source").choices(["codex"]).default("codex"))
    .option("--under <directory>", "include only this directory and its descendants");
  if (mode !== "list") command.option("--rename", "align existing T3 titles with Codex");
  if (mode === "sync") command.option("--dry-run", "preview only (default)")
    .addOption(new Option("--apply", "apply through the running T3 CLI").conflicts("dryRun"));
  command.action(async (options: { under?: string; rename?: boolean; apply?: boolean }) => {
    const overrides = globalOverrides();
    if (options.apply && overrides.dbPath) throw usageError("Use --t3-home instead of --db when applying projects.");
    const source = await readCodexProjects(options.under);
    const items = mode === "list" ? source : await syncProjects(resolveTargetPaths(overrides), source, !!options.apply, !!options.rename);
    if (isJson()) print({ schemaVersion: 1, source: "codex", mode, applied: !!options.apply, projects: items });
    else {
      for (const item of items) {
        const label = "action" in item ? item.action : "codex";
        console.log(`${label}\t${item.title}\t${item.roots.join(", ")}`);
        for (const move of item.moves ?? []) console.log(`  cwd changed: ${move.threadId} · ${move.from} → ${move.to}`);
        for (const mismatch of item.mismatches) console.log(`  cwd mismatch: ${mismatch.threadId} · ${mismatch.cwd}`);
      }
      console.log(`${items.length} projects${mode === "sync" && !options.apply ? " (dry run)" : ""}`);
    }
  });
}

program.command("runtime").description("Inspect the T3 process, persisted activity and service ownership")
  .command("status").description("Read runtime activity without stopping T3 or loading provider histories")
  .action(async () => { print({ schemaVersion: 1, dependencies: { sqlite: inspectSQLiteDependency() }, runtime: await inspectRuntimeStatus(resolveTargetPaths(globalOverrides())) }); });

program.command("links")
  .description("Inspect provider bindings, origins and lineage without changing metadata or transcripts")
  .option("--source <source>", "codex, claude, or opencode")
  .option("--include-subagents", "include child threads in the read-only report")
  .option("--include-archived", "include archived threads in the read-only report")
  .action(async (options: { source?: string; includeSubagents?: boolean; includeArchived?: boolean }) => {
    print(await inspectLinkedThreads(resolveTargetPaths(globalOverrides()), {
      ...(options.source ? { source: sourceName(options.source) } : {}),
      includeSubagents: Boolean(options.includeSubagents), includeArchived: Boolean(options.includeArchived),
    }));
  });

program.command("rename-plan")
  .description("Preview a T3 title change and prepare its native MCP call; never apply it")
  .requiredOption("--thread <id>", "exact T3 thread ID, not the provider session ID")
  .requiredOption("--title <title>", "proposed T3 title")
  .option("--include-subagents", "allow an explicitly selected child thread")
  .option("--include-archived", "allow an explicitly selected archived thread")
  .action(async (options: { thread: string; title: string; includeSubagents?: boolean; includeArchived?: boolean }) => {
    print(await prepareTitlePlan(resolveTargetPaths(globalOverrides()), options.thread, options.title, {
      includeSubagents: Boolean(options.includeSubagents), includeArchived: Boolean(options.includeArchived),
    }));
  });

program.command("list")
  .description("List source conversations")
  .requiredOption("--source <source>", "codex, claude, or opencode")
  .option("--workspace <path>")
  .option("--since <date>", "ISO date/time")
  .action(async (options: { source: string; workspace?: string; since?: string }) => {
    const since = parseSince(options.since);
    const summaries = await sourceAdapter(sourceName(options.source)).discover({ ...(options.workspace ? { workspace: options.workspace } : {}), ...(since ? { since } : {}) });
    if (isJson()) print({ schemaVersion: 1, conversations: summaries });
    else if (!summaries.length) print("No conversations found.");
    else print(summaries.map((item) => `${item.id}\t${item.updatedAt}\t${item.branches}\t${item.workspace}\t${item.title}`).join("\n"));
  });

program.command("show")
  .description("Show an import preview")
  .requiredOption("--source <source>", "codex, claude, or opencode")
  .requiredOption("--thread <id>")
  .option("--workspace <path>")
  .option("--include-incomplete")
  .action(async (options: { source: string; thread: string; workspace?: string; includeIncomplete?: boolean }) => {
    const adapter = sourceAdapter(sourceName(options.source));
    const summaries = await adapter.discover(options.workspace ? { workspace: options.workspace } : {});
    const summary = summaries.find((item) => item.id === options.thread);
    if (!summary) throw usageError(`Conversation not found: ${options.thread}`);
    const conversation = await adapter.load(summary, { ...(options.includeIncomplete !== undefined ? { includeIncomplete: options.includeIncomplete } : {}) });
    print({ schemaVersion: 1, source: conversation.summary, fingerprint: conversation.fingerprint, tasks: conversation.threads.map((thread) => ({ sourceKey: thread.sourceKey, title: thread.title, currentBranch: thread.currentBranch, resumable: Boolean(thread.resumeCursor), turns: thread.turns.length, messages: thread.turns.reduce((sum, turn) => sum + 1 + turn.assistant.length, 0), activities: thread.turns.reduce((sum, turn) => sum + turn.activities.length, 0), plans: thread.turns.reduce((sum, turn) => sum + turn.plans.length, 0), attachments: thread.turns.reduce((sum, turn) => sum + turn.user.attachments.length, 0), warnings: thread.warnings })) });
  });

program.command("doctor")
  .description("Check source and T3 readiness without changing anything")
  .action(async () => {
    const paths = resolveTargetPaths(globalOverrides());
    const sqlite = inspectSQLiteDependency();
    const runtime = await inspectRuntimeStatus(paths);
    let database: Record<string, unknown> = { exists: existsSync(paths.dbPath) };
    if (existsSync(paths.dbPath)) {
      let db: ReturnType<typeof openTargetReadSnapshot> | undefined;
      try {
        if (!sqlite.available) throw new Error(sqlite.message);
        db = openTargetReadSnapshot(paths);
        database = { exists: true, ...validateTargetDatabase(db) };
      }
      catch (error) { database = { exists: true, compatible: false, error: error instanceof Error ? error.message : String(error) }; }
      finally { db?.close(); }
    }
    const staging = existsSync(paths.attachmentsDir) ? readdirSync(paths.attachmentsDir).filter((name) => name.startsWith(".t3-import-staging-")) : [];
    const sources: Record<string, unknown> = {};
    for (const name of sourceNames) {
      if (name === "opencode" && !sqlite.available) { sources[name] = { available: false, error: sqlite.message }; continue; }
      try { const items = await sourceAdapter(name).discover({}); sources[name] = { available: true, conversations: items.length, workspaces: new Set(items.map((item) => item.workspace)).size }; }
      catch (error) { sources[name] = { available: false, error: error instanceof Error ? error.message : String(error) }; }
    }
    print({ schemaVersion: 1, target: paths, dependencies: { sqlite }, runtime, database, sources, indexedDbCaches: discoverT3CacheProfiles(), stagingDirectories: staging });
  });

const cacheCommand = program.command("cache").description("Inspect or reset T3's rebuildable IndexedDB cache");
cacheCommand.command("reset")
  .description("Back up and reset the most recently used T3 IndexedDB cache")
  .option("--yes", "skip confirmation")
  .action(async (options: { yes?: boolean }) => {
    if (!options.yes) {
      if (!process.stdout.isTTY || isJson()) throw usageError("Non-interactive cache reset requires --yes.");
      if (!await confirmCacheReset()) return;
    }
    const paths = resolveTargetPaths(globalOverrides());
    await prepareRuntime(paths);
    const result = await resetT3RebuildableCache(paths);
    print(isJson() ? { schemaVersion: 1, ...result } : formatCacheResetResult(result));
  });

program.command("import")
  .description("Import selected conversations")
  .addOption(new Option("--source <source>", "codex, claude, or opencode"))
  .option("--workspace <path>")
  .option("--target-project <id>", "existing T3 project ID; its root must match the source cwd")
  .option("--no-project", "use native No project for a source cwd already inside T3 scratch")
  .option("--thread <id>", "source conversation id (repeatable)", collect, [])
  .option("--all", "select every matching conversation")
  .option("--since <date>", "ISO date/time")
  .option("--include-incomplete")
  .option("--dry-run")
  .option("--yes")
  .option("--non-interactive")
  .option("--no-resume")
  .option("--mark-source-title", "prefix successfully imported Codex source titles with [T3]")
  .action(async (options: { source?: string; workspace?: string; targetProject?: string; noProject?: boolean; thread: string[]; all?: boolean; since?: string; includeIncomplete?: boolean; dryRun?: boolean; yes?: boolean; nonInteractive?: boolean; resume: boolean; markSourceTitle?: boolean }) => {
    validateDestinationOptions(options);
    if (options.markSourceTitle && (options.source !== "codex" || !options.workspace || (!options.all && !options.thread.length) || !options.resume || options.includeIncomplete)) {
      throw usageError("--mark-source-title requires an explicit resumable Codex import and cannot be combined with --include-incomplete.");
    }
    if ((options.targetProject || options.noProject) && (!options.source || !options.workspace || (!options.all && !options.thread.length))) throw usageError("Destination selection requires --source, --workspace, and --thread or --all; it is not available through the TUI yet.");
    if (!options.source || !options.workspace || (!options.all && options.thread.length === 0)) {
      if (options.dryRun) throw usageError("Dry-run import requires --source, --workspace, and either --thread or --all.");
      if (process.stdout.isTTY && !options.nonInteractive && !isJson()) {
        const paths = resolveTargetPaths(globalOverrides());
        const source = options.source ? sourceName(options.source) : undefined;
        const provider = globalOverrides().providerInstance;
        await runTui({
          paths,
          ...(source ? { initialSource: source } : {}),
          ...(options.workspace ? { initialWorkspace: options.workspace } : {}),
          ...(provider ? { initialProvider: provider } : {}),
          resetCache: shouldResetCache(),
        });
        return;
      }
      throw usageError("Non-interactive import requires --source, --workspace, and either --thread or --all.");
    }
    if (options.all && options.thread.length) throw usageError("--all and --thread are mutually exclusive.");
    if (!options.dryRun && !options.yes) {
      if (!process.stdout.isTTY || options.nonInteractive || isJson()) throw usageError("Non-interactive imports require --yes.");
      if (!options.markSourceTitle && !await confirmImport(options.all ? 1 : options.thread.length)) return;
    }
    const source = sourceName(options.source);
    const adapter = sourceAdapter(source);
    const since = parseSince(options.since);
    const summaries = await adapter.discover({ workspace: options.workspace, ...(since ? { since } : {}), ...(options.includeIncomplete !== undefined ? { includeIncomplete: options.includeIncomplete } : {}) });
    const selected: SourceSummary[] = options.all ? summaries : options.thread.map((id) => {
      const summary = summaries.find((item) => item.id === id);
      if (!summary) throw usageError(`Conversation not found in workspace: ${id}`);
      return summary;
    });
    const loaded = await Promise.all(selected.map(async (summary) => ({ conversation: await adapter.load(summary, { workspace: options.workspace!, ...(since ? { since } : {}), ...(options.includeIncomplete !== undefined ? { includeIncomplete: options.includeIncomplete } : {}) }), resume: options.resume })));
    if (options.markSourceTitle && !options.dryRun && !options.yes) {
      const titles = previewCodexImportTitles(loaded);
      if (titles.size > 0) {
        console.log("Proposed Codex titles for newly imported, settled conversations:");
        for (const { conversation: { summary } } of loaded) {
          const title = titles.get(summary.id);
          if (title) console.log(`${summary.id}: ${JSON.stringify(summary.title)} → ${JSON.stringify(title)}`);
        }
      }
      if (!await confirmImport(loaded.length)) return;
    }
    const paths = resolveTargetPaths(globalOverrides());
    await prepareRuntime(paths, Boolean(options.dryRun));
    const result: ImportRunResult = await importConversations(loaded, paths, { ...globalOverrides(), dryRun: Boolean(options.dryRun), resume: options.resume, ...(options.targetProject ? { targetProject: options.targetProject } : {}), ...(options.noProject ? { noProject: true } : {}) });
    if (options.markSourceTitle) await markCodexImportTitles(result, loaded.map(({ conversation }) => conversation.summary));
    await attachCacheReset(result, paths, result.results.some((item) => item.status === "imported"));
    print(result);
  });

program.command("replace")
  .description("Replace canonical T3 tasks with complete provider transcripts")
  .addOption(new Option("--source <source>", "codex, claude, or opencode"))
  .option("--workspace <path>")
  .option("--thread <id>", "source conversation id (repeatable)", collect, [])
  .option("--dry-run")
  .option("--yes")
  .option("--non-interactive")
  .action(async (options: { source?: string; workspace?: string; thread: string[]; dryRun?: boolean; yes?: boolean; nonInteractive?: boolean }) => {
    if (!options.source || !options.workspace || options.thread.length === 0) {
      if (options.dryRun) throw usageError("Dry-run replacement requires --source, --workspace, and --thread.");
      if (process.stdout.isTTY && !options.nonInteractive && !isJson()) {
        const paths = resolveTargetPaths(globalOverrides());
        const source = options.source ? sourceName(options.source) : undefined;
        await runTui({
          paths, mode: "replace",
          ...(source ? { initialSource: source } : {}),
          ...(options.workspace ? { initialWorkspace: options.workspace } : {}),
          resetCache: shouldResetCache(),
        });
        return;
      }
      throw usageError("Non-interactive replacement requires --source, --workspace, and --thread.");
    }
    if (!options.dryRun && !options.yes && (!process.stdout.isTTY || options.nonInteractive || isJson())) throw usageError("Non-interactive replacement requires --yes.");
    if (!options.dryRun && !options.yes && !await confirmReplace(options.thread.length)) return;
    const source = sourceName(options.source);
    const adapter = sourceAdapter(source);
    const summaries = await adapter.discover({ workspace: options.workspace });
    const selected = [...new Set(options.thread)].map((id) => {
      const summary = summaries.find((item) => item.id === id);
      if (!summary) throw usageError(`Conversation not found in workspace: ${id}`);
      return summary;
    });
    const loaded = await Promise.all(selected.map(async (summary) => ({ conversation: await adapter.load(summary, { workspace: options.workspace! }) })));
    const paths = resolveTargetPaths(globalOverrides());
    await prepareRuntime(paths, Boolean(options.dryRun));
    const result = await replaceConversations(loaded, paths, { ...globalOverrides(), dryRun: Boolean(options.dryRun) });
    await attachCacheReset(result, paths, result.results.some((item) => item.status === "replaced"));
    print(result);
    if (result.hasConflicts) process.exitCode = 7;
  });

program.command("sync")
  .description("Append new turns to imported tasks and safely adopt matching native Codex threads")
  .addOption(new Option("--source <source>", "codex, claude, or opencode"))
  .option("--workspace <path>")
  .option("--thread <id>", "source conversation id (repeatable)", collect, [])
  .option("--all", "synchronize linked tasks; omit --workspace to scan all Codex projects")
  .option("--since <date>", "ISO date/time")
  .option("--dry-run")
  .option("--yes")
  .option("--non-interactive")
  .option("--summary", "print a compact synchronization report")
  .action(async (options: { source?: string; workspace?: string; thread: string[]; all?: boolean; since?: string; dryRun?: boolean; yes?: boolean; nonInteractive?: boolean; summary?: boolean }) => {
    if (!options.source || (!options.workspace && !options.all) || (!options.all && options.thread.length === 0)) {
      if (options.dryRun) throw usageError("Dry-run sync requires --source and either --all or --workspace with --thread.");
      if (process.stdout.isTTY && !options.nonInteractive && !isJson()) {
        const paths = resolveTargetPaths(globalOverrides());
        const source = options.source ? sourceName(options.source) : undefined;
        const provider = globalOverrides().providerInstance;
        await runTui({
          paths, mode: "sync",
          ...(source ? { initialSource: source } : {}),
          ...(options.workspace ? { initialWorkspace: options.workspace } : {}),
          ...(provider ? { initialProvider: provider } : {}),
          resetCache: shouldResetCache(),
        });
        return;
      }
      throw usageError("Non-interactive sync requires --source and either --all or --workspace with --thread.");
    }
    if (options.all && options.thread.length) throw usageError("--all and --thread are mutually exclusive.");
    if (!options.dryRun && !options.yes && (!process.stdout.isTTY || options.nonInteractive || isJson())) {
      throw usageError("Non-interactive synchronization requires --yes.");
    }
    if (!options.dryRun && !options.yes) {
      if (!await confirmSync(options.all ? 1 : options.thread.length)) return;
    }
    const source = sourceName(options.source);
    const adapter = sourceAdapter(source);
    if (options.all && !options.workspace) {
      if (options.since) throw usageError("--since requires --workspace when synchronizing; a global sync checks every linked conversation.");
      const paths = resolveTargetPaths(globalOverrides());
      await prepareRuntime(paths, Boolean(options.dryRun));
      const result = await syncAllLinkedConversations(adapter, paths, { ...globalOverrides(), dryRun: Boolean(options.dryRun) });
      await attachCacheReset(result, paths, result.results.some((item) => item.status === "synced"));
      printSync(result, options.summary);
      if (result.hasConflicts) process.exitCode = 7;
      return;
    }
    const since = parseSince(options.since);
    const summaries = await adapter.discover({ workspace: options.workspace!, ...(since ? { since } : {}) });
    const selected = options.all ? summaries : options.thread.map((id) => {
      const summary = summaries.find((item) => item.id === id);
      if (!summary) throw usageError(`Conversation not found in workspace: ${id}`);
      return summary;
    });
    const paths = resolveTargetPaths(globalOverrides());
    const loaded = await Promise.all(selected.map(async (summary) => ({ conversation: await adapter.load(summary, { workspace: options.workspace! }) })));
    const eligible = options.all
      ? (await Promise.all(loaded.map(async (selection) => ({ selection, preview: await inspectConversationSync(selection.conversation, paths) })))).filter((item) => item.preview.previouslyImported).map((item) => item.selection)
      : loaded;
    await prepareRuntime(paths, Boolean(options.dryRun));
    const result = await syncConversations(eligible, paths, { ...globalOverrides(), dryRun: Boolean(options.dryRun) });
    await attachCacheReset(result, paths, result.results.some((item) => item.status === "synced"));
    printSync(result, options.summary);
    if (result.hasConflicts) process.exitCode = 7;
  });

try {
  await program.parseAsync(process.argv);
} catch (error) {
  if (isJson()) print({ schemaVersion: 1, status: "error", error: error instanceof Error ? error.message : String(error) });
  else console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = error instanceof ImporterError ? error.exitCode : error instanceof z.ZodError ? 2 : 6;
} finally {
  try {
    // Ink may exit immediately on Ctrl+C while its async database operation is
    // still running. Wait before disposing adapters or restarting the server.
    await activeOperation;
    await disposeSourceAdapters();
  }
  finally {
    try {
      // A TUI exit or signal may arrive while the asynchronous stop is in flight.
      maintenance ??= await maintenancePromise;
      if (maintenance) {
        console.error(`Restoring T3 runtime ${maintenance.label}…`);
        await maintenance.restore();
        console.error("T3 service is ready.");
      }
    } catch (cause) {
      // A failed pause already attempted restoration and reported its own error.
      if (maintenance) {
        const error = cause instanceof Error ? cause.message : String(cause);
        if (isJson()) pendingJson = { schemaVersion: 1, status: "error", error, operation: pendingJson ?? null };
        else console.error(error);
        process.exitCode = 6;
      }
    } finally {
      if (handlingSignals) {
        process.off("SIGINT", onInterrupt);
        process.off("SIGTERM", onTerminate);
      }
      if (interrupted) process.exitCode = interrupted === "SIGINT" ? 130 : 143;
      if (pendingJson !== undefined) console.log(JSON.stringify(pendingJson));
    }
  }
}
