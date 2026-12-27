import { execFileSync } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { safetyError, writeError } from "../core/errors.js";
import type { TargetPaths } from "../core/types.js";
import { canonicalPath } from "../core/util.js";
import type { CodexProject } from "../sources/codexProjects.js";
import { inspectRuntime, openTargetReadSnapshot, runtimeMaintenancePath, targetMigration } from "./schema.js";

interface Target { id: string; title: string; root: string; archived: string | null }

function targets(paths: TargetPaths): Target[] {
  const db = openTargetReadSnapshot(paths);
  try {
    targetMigration(db);
    const archived = (db.pragma("table_info(projection_projects)") as Array<{ name: string }>).some((column) => column.name === "archived_at");
    return db.prepare(`SELECT project_id id, title, workspace_root root, ${archived ? "archived_at" : "NULL"} archived
      FROM projection_projects WHERE deleted_at IS NULL`).all() as Target[];
  } finally { db.close(); }
}

export function planProjects(projects: CodexProject[], existing: Target[], rename: boolean) {
  const byRoot = new Map<string, Target[]>();
  for (const target of existing) {
    const key = canonicalPath(target.root);
    const matches = byRoot.get(key) ?? [];
    matches.push(target);
    byRoot.set(key, matches);
  }
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const project of projects) for (const root of project.roots) {
    const key = canonicalPath(root);
    if (seen.has(key)) duplicates.add(key);
    seen.add(key);
  }
  return projects.map((project) => {
    const root = project.roots[0];
    const matches = root ? byRoot.get(canonicalPath(root)) ?? [] : [];
    const target = matches[0];
    const action = !root || project.roots.length !== 1 ? "unsupported-roots"
      : !project.title.trim() || project.title.startsWith("-") || /[\x00-\x1f]/u.test(project.title) ? "invalid-title"
      : !statSync(root, { throwIfNoEntry: false })?.isDirectory() ? "missing-directory"
      : duplicates.has(canonicalPath(root)) || matches.length > 1 ? "ambiguous"
      : !target ? "create" : target.archived != null ? "archived"
      : target.title === project.title ? "matched" : rename ? "rename" : "preserve-title";
    return { ...project, action, targetId: target?.id, currentTitle: target?.title };
  });
}

export async function syncProjects(paths: TargetPaths, projects: CodexProject[], apply: boolean, rename: boolean) {
  const plan = () => planProjects(projects, targets(paths), rename);
  const items = plan();
  const changes = items.filter((item) => item.action === "create" || item.action === "rename");
  if (!apply) return items;
  if (items.some((item) => !["create", "rename", "matched", "preserve-title", "archived"].includes(item.action))) {
    throw safetyError("Resolve missing, ambiguous or unsupported projects before applying. Review projects diff.");
  }
  const bundled = join(homedir(), ".t3", "bin", process.platform === "win32" ? "t3.exe" : "t3");
  const cli = existsSync(bundled) ? bundled : "t3";
  for (const item of changes) {
    if (existsSync(runtimeMaintenancePath(paths)) || !(await inspectRuntime(paths)).live) {
      throw safetyError("Start T3 and finish any maintenance before applying project changes.");
    }
    const current = plan().find((row) => row.id === item.id);
    if (current?.action !== item.action || current.targetId !== item.targetId || current.currentTitle !== item.currentTitle) {
      throw safetyError("Project state changed. Review projects diff and retry.");
    }
    const args = item.action === "create" ? ["add", "--title", item.title, item.roots[0]!]
      : ["rename", item.targetId!, item.title];
    try {
      execFileSync(cli, ["project", ...args, "--base-dir", paths.t3Home], {
        env: { ...process.env, T3CODE_HOME: paths.t3Home }, stdio: "pipe", timeout: 30_000,
      });
    } catch {
      throw writeError(`T3 CLI failed for ${item.title}. Check t3 project --help and rerun projects diff. Earlier changes may have succeeded.`);
    }
    const verified = plan().find((row) => row.id === item.id);
    if (verified?.action !== "matched" || (item.targetId && verified.targetId !== item.targetId)) {
      throw writeError(`Could not verify ${item.title}. Review projects diff before retrying.`);
    }
    item.targetId = verified.targetId;
    item.action = item.action === "create" ? "created" : "renamed";
  }
  return items;
}
