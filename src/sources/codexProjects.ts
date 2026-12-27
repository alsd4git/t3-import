import Database from "better-sqlite3";
import { existsSync, statSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { sourceError } from "../core/errors.js";
import { canonicalPath, isObject, pathContains } from "../core/util.js";
import { codexRoot, codexSummaries } from "./codex.js";

export interface CodexProject {
  id: string;
  title: string;
  roots: string[];
  moves?: Array<{ threadId: string; from: string; to: string }>;
  mismatches: Array<{ threadId: string; cwd: string }>;
}

function legacyAssignments(home: string): Map<string, string> {
  const file = join(home, ".codex-global-state.sqlite");
  const assignments = new Map<string, string>();
  if (!existsSync(file)) return assignments;
  const db = new Database(file, { readonly: true });
  try {
    const settings = db.prepare("SELECT key, value FROM settings WHERE key IN (?, ?)").all(
      "thread-project-assignments", "app-server-project-id-by-legacy-project-id-by-host",
    ) as Array<{ key: string; value: string }>;
    const values = new Map(settings.map(({ key, value }) => [key, JSON.parse(value) as unknown]));
    const hosts = values.get("app-server-project-id-by-legacy-project-id-by-host");
    const ids = isObject(hosts) ? hosts[`local:${home}`] : undefined;
    const threads = values.get("thread-project-assignments");
    if (isObject(threads)) for (const [thread, entry] of Object.entries(threads)) {
      if (!isObject(entry) || entry.projectKind !== "local" || typeof entry.projectId !== "string") continue;
      const id = isObject(ids) ? ids[entry.projectId] : undefined;
      assignments.set(thread, typeof id === "string" ? id : entry.projectId);
    }
    return assignments;
  } finally { db.close(); }
}

export async function readCodexProjects(under?: string): Promise<CodexProject[]> {
  const home = resolve(codexRoot());
  const file = join(home, "state_5.sqlite");
  if (!existsSync(file)) throw sourceError(`Codex project database not found: ${file}`);
  if (under !== undefined && (!under.trim() || !statSync(under, { throwIfNoEntry: false })?.isDirectory())) {
    throw sourceError("--under requires an existing directory.");
  }
  const rollouts = await codexSummaries({});
  const db = new Database(file, { readonly: true });
  try {
    db.exec("BEGIN DEFERRED");
    const rows = db.prepare(`SELECT p.id, p.name title, r.path FROM projects p
      LEFT JOIN project_roots r ON p.id=r.project_id ORDER BY p.position,p.id,r.position`).all() as
      Array<{ id: string; title: string; path: string | null }>;
    const projects = new Map<string, CodexProject>();
    for (const row of rows) {
      const project = projects.get(row.id) ?? { id: row.id, title: row.title, roots: [], mismatches: [] };
      if (row.path !== null) {
        if (!isAbsolute(row.path)) throw sourceError("Codex project root must be absolute.");
        project.roots.push(row.path);
      }
      projects.set(row.id, project);
    }
    const legacy = legacyAssignments(home);
    const byThread = new Map(rollouts.map((row) => [row.id, row]));
    const threads = db.prepare("SELECT id, project_id, cwd FROM threads WHERE archived=0").iterate() as Iterable<{ id: string; project_id: string | null; cwd: string }>;
    for (const thread of threads) {
      const project = projects.get(thread.project_id ?? legacy.get(thread.id) ?? "");
      const rollout = byThread.get(thread.id);
      const cwd = rollout?.workspace ?? thread.cwd;
      if (project && rollout?.originalWorkspace && canonicalPath(rollout.originalWorkspace) !== canonicalPath(cwd)) {
        (project.moves ??= []).push({ threadId: thread.id, from: rollout.originalWorkspace, to: cwd });
      }
      if (project && !project.roots.some((root) => canonicalPath(root) === canonicalPath(cwd))) {
        project.mismatches.push({ threadId: thread.id, cwd });
      }
    }
    return [...projects.values()].filter((project) => !under || project.roots.some((root) => pathContains(under, root)));
  } finally { db.close(); }
}
