import type { ImportRunResult, ImportSelection, SourceSummary } from "../core/types.js";
import { canonicalPath, isObject, stringValue } from "../core/util.js";
import { CodexAppServerSession } from "./codexAppServer.js";

const T3_PREFIX = /^\[T3(?: subagent)?\](?:\s+|$)/u;

export function withoutCodexT3Marker(title: string): string {
  return title.replace(T3_PREFIX, "");
}

export function codexT3Title(title: string): string {
  return T3_PREFIX.test(title) ? title : `[T3] ${title}`;
}

export function previewCodexImportTitles(selections: ImportSelection[]): Map<string, string> {
  const titles = new Map<string, string>();
  for (const { conversation, resume } of selections) {
    if (!resume || conversation.summary.status !== "complete") continue;
    for (const thread of conversation.threads) {
      if (thread.source !== "codex" || !thread.currentBranch || !thread.resumeCursor) continue;
      const proposed = codexT3Title(thread.title);
      if (proposed !== thread.title) titles.set(thread.sourceSessionId, proposed);
    }
  }
  return titles;
}

export async function markCodexImportTitles(result: ImportRunResult, summaries: SourceSummary[]): Promise<void> {
  const sources = new Map(summaries.map((summary) => [summary.id, summary]));
  let session: CodexAppServerSession | undefined;
  let connectionFailed = false;
  try {
    for (const item of result.results) {
      if (item.source !== "codex" || item.status === "already-imported") continue;
      const source = sources.get(item.sourceId);
      if (!source || !item.resumable) {
        item.warnings.push("Source title marker skipped because this import does not have a resumable Codex binding.");
        continue;
      }
      if (source.status !== "complete") {
        item.warnings.push("Source title marker skipped because the Codex transcript has unfinished work.");
        continue;
      }
      const proposed = codexT3Title(item.title);
      if (proposed === item.title || item.status === "dry-run") {
        item.sourceTitleMarker = { title: proposed, status: proposed === item.title ? "unchanged" : "planned" };
        continue;
      }
      try {
        if (connectionFailed) throw new Error("Codex app-server is unavailable.");
        if (!session) {
          connectionFailed = true;
          session = await CodexAppServerSession.connect();
          connectionFailed = false;
        }
        const current = await session.read(source.id, false);
        const path = stringValue(current?.path);
        const cwd = stringValue(current?.cwd);
        if (current?.id !== source.id || !path || canonicalPath(path) !== canonicalPath(source.path)
          || !cwd || canonicalPath(cwd) !== canonicalPath(source.workspace)
          || current.parentThreadId || (isObject(current.source) && "subAgent" in current.source)) {
          throw new Error("Codex source identity could not be verified.");
        }
        if (!isObject(current.status) || !["notLoaded", "idle"].includes(String(current.status.type))) {
          throw new Error("Codex did not report an idle source thread.");
        }
        const name = stringValue(current.name);
        if (name === proposed) {
          item.sourceTitleMarker = { title: proposed, status: "unchanged" };
          continue;
        }
        if (name !== item.title) throw new Error("The original Codex title is missing or changed during import.");
        await session.setName(source.id, proposed);
        const updated = await session.read(source.id, false);
        if (updated?.id !== source.id || updated.name !== proposed) throw new Error("Codex did not confirm the requested title.");
        item.sourceTitleMarker = { title: proposed, status: "renamed" };
      } catch (error) {
        item.sourceTitleMarker = { title: proposed, status: "unconfirmed" };
        item.warnings.push(`T3 import succeeded, but the Codex title marker was not confirmed. ${error instanceof Error ? error.message.split("\n")[0] : "Check the source title in Codex."}`);
      }
    }
  } finally {
    await session?.close();
  }
}
