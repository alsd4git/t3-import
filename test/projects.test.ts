import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { codexSummaries } from "../src/sources/codex.js";
import { readCodexProjects, type CodexProject } from "../src/sources/codexProjects.js";
import { planProjects, syncProjects } from "../src/target/projects.js";
import { createTarget } from "./helpers.js";

let home: string;
let project: CodexProject;
beforeEach(() => {
  home = mkdtempSync(join(tmpdir(), "t3-projects-"));
  vi.stubEnv("CODEX_HOME", home);
  project = { id: "p", title: "📁 Project", roots: [home], mismatches: [] };
});
afterEach(() => {
  vi.unstubAllEnvs();
  rmSync(home, { recursive: true, force: true });
});

it("scopes by directory boundary and checks the rollout cwd against legacy local assignments", async () => {
  const root = join(home, "Personal");
  mkdirSync(root);
  mkdirSync(join(home, "sessions"));
  const db = new Database(join(home, "state_5.sqlite"));
  db.exec(`CREATE TABLE projects(id,name,position); CREATE TABLE project_roots(project_id,path,position);
    CREATE TABLE threads(id,project_id,cwd,archived);
    INSERT INTO projects VALUES ('p','Project',0),('q','Other',1)`);
  db.prepare("INSERT INTO project_roots VALUES ('p',?,0),('q',?,0)").run(root, root + "-other");
  db.prepare("INSERT INTO threads VALUES ('t',NULL,?,0)").run(root);
  db.close();
  const settings = new Database(join(home, ".codex-global-state.sqlite"));
  settings.exec("CREATE TABLE settings(key,value)");
  const insert = settings.prepare("INSERT INTO settings VALUES (?,?)");
  insert.run("thread-project-assignments", JSON.stringify({ t: { projectKind: "local", projectId: "old" } }));
  insert.run("app-server-project-id-by-legacy-project-id-by-host", JSON.stringify({ [`local:${home}`]: { old: "p" } }));
  settings.close();
  writeFileSync(join(home, "sessions", "t.jsonl"), JSON.stringify({ type: "session_meta", payload: { id: "t", cwd: home } }) + "\n");
  expect(await readCodexProjects(root)).toEqual([{ id: "p", title: "Project", roots: [root], mismatches: [{ threadId: "t", cwd: home }] }]);
  writeFileSync(join(home, "sessions", "t.jsonl"), [
    { type: "session_meta", payload: { id: "t", cwd: home } },
    { type: "turn_context", payload: { cwd: root } },
    { type: "turn_context", payload: { model: "fixture" } },
  ].map((row) => JSON.stringify(row)).join("\n"));
  expect(await readCodexProjects(root)).toEqual([{
    id: "p", title: "Project", roots: [root], mismatches: [], moves: [{ threadId: "t", from: home, to: root }],
  }]);
  expect(await codexSummaries({ workspace: home })).toEqual([]);
  expect(await codexSummaries({ workspace: root })).toMatchObject([{ originalWorkspace: home, workspace: root }]);
});

it("resolves the last operational directory without a desktop catalog", async () => {
  mkdirSync(join(home, "sessions"));
  const cwd = join(home, "new");
  writeFileSync(join(home, "sessions", "t.jsonl"), [
    { type: "session_meta", payload: { id: "t", cwd: home } },
    { type: "turn_context", payload: { cwd: join(home, "intermediate") } },
    { type: "turn_context", payload: { cwd } },
  ].map((row) => JSON.stringify(row)).join("\n"));
  expect(await codexSummaries({ workspace: cwd })).toMatchObject([{ originalWorkspace: home, workspace: cwd }]);
});

it("preserves titles unless requested and skips archived projects", () => {
  const existing = { id: "t", title: "Custom", root: home, archived: null };
  expect(planProjects([project], [existing], false)[0]?.action).toBe("preserve-title");
  expect(planProjects([project], [existing], true)[0]?.action).toBe("rename");
  expect(planProjects([project], [{ ...existing, title: project.title }], true)[0]?.action).toBe("matched");
  expect(planProjects([project], [{ ...existing, archived: "2026-01-01" }], true)[0]?.action).toBe("archived");
  expect(planProjects([project], [existing, existing], true)[0]?.action).toBe("ambiguous");
});

it("blocks ambiguous, missing and multi-root projects before writing", async () => {
  const paths = createTarget(home, 185);
  const items = [project, { ...project, id: "q" }, { ...project, roots: [join(home, "missing")] }, { ...project, roots: [home, home] }];
  expect((await syncProjects(paths, items, false, false)).map((item) => item.action))
    .toEqual(["ambiguous", "ambiguous", "missing-directory", "unsupported-roots"]);
  await expect(syncProjects(paths, items, true, false)).rejects.toThrow("Resolve missing");
});

it("allows offline previews and refuses offline writes", async () => {
  const paths = createTarget(home, 185);
  expect((await syncProjects(paths, [project], false, false))[0]?.action).toBe("create");
  await expect(syncProjects(paths, [project], true, false)).rejects.toThrow("Start T3");
});

vi.mock("node:child_process", async (importOriginal) => ({
  ...await importOriginal<typeof import("node:child_process")>(),
  execFileSync: vi.fn(),
}));

it("uses the CLI for live changes, verifies each projection and repeats without writes", async () => {
  const paths = createTarget(home, 185);
  writeFileSync(paths.runtimeStatePath, JSON.stringify({ pid: process.pid }));
  const cli = vi.mocked(execFileSync);
  cli.mockImplementationOnce(() => {
    const db = new Database(paths.dbPath);
    try {
      db.prepare(`INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at)
        VALUES ('t',?,?,'[]','2026','2026')`).run(project.title, home);
    } finally { db.close(); }
    return Buffer.alloc(0);
  });
  expect((await syncProjects(paths, [project], true, false))[0]?.action).toBe("created");
  expect(cli).toHaveBeenCalledWith(expect.any(String), ["project", "add", "--title", project.title, home, "--base-dir", home], expect.any(Object));
  expect((await syncProjects(paths, [project], true, false))[0]?.action).toBe("matched");
  expect(cli).toHaveBeenCalledTimes(1);
  const updated = { ...project, title: "New title" };
  await expect(syncProjects(paths, [updated], true, true)).rejects.toThrow("Could not verify");
  expect(cli).toHaveBeenLastCalledWith(expect.any(String), ["project", "rename", "t", updated.title, "--base-dir", home], expect.any(Object));
});
