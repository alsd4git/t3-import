import { execFileSync } from "node:child_process";
import Database from "better-sqlite3";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { liveHistory, localOrigin } from "../src/target/live.js";
import { createTarget } from "./helpers.js";

vi.mock("node:child_process", async (original) => ({
  ...await original<typeof import("node:child_process")>(), execFileSync: vi.fn(() => "synthetic"),
}));

let root: string;
let paths: ReturnType<typeof createTarget>;
const calls: Array<{ tag: string; payload: unknown }> = [];
let truncated = false;
class FakeSocket {
  static OPEN = 1;
  readyState = 1;
  onopen?: () => void;
  onmessage?: (frame: { data: string }) => void;
  constructor() { queueMicrotask(() => this.onopen?.()); }
  close() {}
  send(data: string) {
    const { id, tag, payload } = JSON.parse(data);
    calls.push({ tag, payload });
    const value = tag === "agentSessions.scan"
      ? { truncated, candidates: [{ projectId: "id", path: root, threadCount: 1, sources: ["codex"], lastActiveAt: null }] }
      : { importedCount: 1, skippedCount: 0 };
    this.onmessage?.({ data: JSON.stringify({ _tag: "Exit", requestId: id, exit: { _tag: "Success", value } }) });
  }
}
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "live-history-"));
  paths = createTarget(root, 185);
  const db = new Database(paths.dbPath);
  db.prepare("INSERT INTO projection_projects(project_id,title,workspace_root,scripts_json,created_at,updated_at) VALUES ('id','Test',?,'[]','2026','2026')").run(root);
  db.close();
  writeFileSync(paths.runtimeStatePath, JSON.stringify({ origin: "http://127.0.0.1:1234", pid: process.pid }));
  vi.stubGlobal("WebSocket", FakeSocket);
  vi.stubGlobal("fetch", vi.fn(async () => Response.json({ ticket: "fixture" })));
  calls.length = 0;
  truncated = false;
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  rmSync(root, { force: true, recursive: true });
});

it("scans with read permission and never writes without an explicit workspace", async () => {
  expect((await liveHistory(paths)).projects).toMatchObject([{ title: "Test", path: root }]);
  expect(vi.mocked(execFileSync).mock.calls[0]?.[1]).not.toContain("orchestration:operate");
  await expect(liveHistory(paths, undefined, true)).rejects.toThrow("explicit workspace");
  expect(calls.map((item) => item.tag)).toEqual(["agentSessions.scan"]);
});

it("rescans and pins the destination on apply", async () => {
  const [project] = (await liveHistory(paths)).projects;
  const report = await liveHistory(paths, root, true, project);
  expect(report).toMatchObject({ result: { importedCount: 1, skippedCount: 0 } });
  expect(calls.at(-1)).toEqual({ tag: "agentSessions.import", payload: { projectId: "id", expectedWorkspaceRoot: root } });
});

it("refuses stale, missing or truncated selections", async () => {
  const [project] = (await liveHistory(paths)).projects;
  await expect(liveHistory(paths, root, true, { ...project!, threadCount: 2 })).rejects.toThrow("selection changed");
  await expect(liveHistory(paths, join(root, "other"), true)).rejects.toThrow("selection changed");
  truncated = true;
  await expect(liveHistory(paths, root, true)).rejects.toThrow("truncated");
  expect(calls.every(({ tag }) => tag === "agentSessions.scan")).toBe(true);
});

it("never sends credentials to a remote or redirected runtime", async () => {
  for (const value of ["http://localhost:123@host", "http://example.org:123", "http://127.0.0.1:123/path"]) {
    expect(() => localOrigin(value)).toThrow();
  }
  vi.mocked(fetch).mockRejectedValueOnce(Error("private detail"));
  await expect(liveHistory(paths)).rejects.toThrow("Could not authenticate");
  expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ redirect: "error" }));
});

it("recognizes the Windows desktop launcher without evaluating command text", async () => {
  const { windowsCliEntry } = await import("../src/target/t3Cli.js");
  const executable = String.raw`C:\Programs\t3code\T3 Code (Beta).exe`;
  const entry = String.raw`C:\Programs\t3code\resources\server.asar\apps\server\dist\bin.mjs`;
  expect(windowsCliEntry(`@echo off\r\n"${executable}" "${entry}" %*\r\n`)).toEqual({ executable, entry });
  expect(() => windowsCliEntry(`"${executable}" "C:\\other.mjs" %*`)).toThrow("Unsupported");
});
