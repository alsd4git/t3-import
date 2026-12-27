import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { safetyError, writeError } from "../core/errors.js";
import type { TargetPaths } from "../core/types.js";
import { canonicalPath } from "../core/util.js";
import { runT3Cli } from "./t3Cli.js";
import { openTargetReadSnapshot, runtimeMaintenancePath, targetMigration } from "./schema.js";

const candidate = z.object({
  projectId: z.string().optional(), path: z.string().min(1), sources: z.array(z.string()),
  threadCount: z.number().int().nonnegative(), lastActiveAt: z.string().nullable(),
});
const scan = z.object({ candidates: z.array(candidate), truncated: z.boolean().optional() });
const counts = z.object({ importedCount: z.number().int().nonnegative(), skippedCount: z.number().int().nonnegative() });
export type LiveProject = z.infer<typeof candidate> & { projectId: string; title: string };
export const liveWarning = "All eligible providers and sessions in this project. T3 considers recent history (30 days), keeps up to 200 messages per session and may restore deleted imports. No importer backup.";

export function localOrigin(value: string): string {
  if (!/^http:\/\/(127\.0\.0\.1|\[::1\]|localhost):[0-9]{1,5}$/u.test(value)) throw safetyError("Live import requires a local T3 loopback origin.");
  const url = new URL(value);
  if (!url.port || url.port === "0") throw safetyError("Invalid T3 runtime port.");
  return url.origin;
}

function readTarget(paths: TargetPaths, projectId?: string) {
  if (paths.dbPath !== join(paths.t3Home, "userdata", "statev2.sqlite") || existsSync(runtimeMaintenancePath(paths))) {
    throw safetyError("Live import requires the current V2 database outside maintenance.");
  }
  const db = openTargetReadSnapshot(paths);
  try {
    if (targetMigration(db) !== 185) throw safetyError("Live import requires T3 0.1.18 (migration 185).");
    const projects = db.prepare("SELECT project_id id,title,workspace_root root FROM projection_projects WHERE deleted_at IS NULL AND archived_at IS NULL").all() as Array<{id:string;title:string;root:string}>;
    const history = projectId ? db.prepare(`SELECT t.thread_id id, count(m.message_id) messages, max(m.updated_at) updated
      FROM orchestration_v2_projection_threads t LEFT JOIN orchestration_v2_projection_messages m ON m.thread_id=t.thread_id
      WHERE t.project_id=? AND t.deleted_at IS NULL AND t.thread_id LIKE 'import:%' GROUP BY t.thread_id`).all(projectId) as Array<{id:string;messages:number;updated:string|null}> : [];
    return { projects, history };
  } finally { db.close(); }
}

async function connect(paths: TargetPaths, apply: boolean) {
  if (!existsSync(paths.runtimeStatePath)) throw safetyError("Start the local T3 server before using live history.");
  const marker = JSON.parse(readFileSync(paths.runtimeStatePath, "utf8"));
  const origin = localOrigin(marker.origin);
  if (!Number.isSafeInteger(marker.pid) || marker.pid <= 0) throw safetyError("Missing T3 runtime PID.");
  try { process.kill(marker.pid, 0); } catch { throw safetyError("T3 runtime is no longer available."); }
  let ticket: string;
  try {
    const token = runT3Cli(paths, ["auth", "session", "issue",
      "--scope", "orchestration:read", ...(apply ? ["--scope", "orchestration:operate"] : []),
      "--ttl", "5m", "--token-only"]).trim();
    const response = await fetch(origin + "/api/auth/websocket-ticket/rpc", {
      method: "POST", headers: { authorization: `Bearer ${token}` }, redirect: "error", signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) throw Error();
    ticket = z.object({ ticket: z.string().min(1) }).parse(await response.json()).ticket;
  } catch { throw safetyError("Could not authenticate with local T3. Check the T3 CLI and running server."); }
  const ws = new WebSocket(origin.replace("http:", "ws:") + "/ws?orchestrationProtocol=2&wsTicket=" + encodeURIComponent(ticket));
  let seq = 0;
  function wait(send?: { tag: string; payload: object }) {
    return new Promise<unknown>((resolve, reject) => {
      const fail = () => {
        clearTimeout(timer);
        reject(writeError("T3 RPC interrupted or rejected. Check project history before retrying."));
      };
      const timer = setTimeout(fail, send ? 120000 : 10000);
      ws.onerror = ws.onclose = fail;
      if (!send) {
        ws.onopen = () => { clearTimeout(timer); resolve(undefined); };
        return;
      }
      const id = String(++seq);
      ws.onmessage = ({ data }) => {
        try {
          const frame = JSON.parse(String(data));
          if (frame._tag !== "Exit" || frame.requestId !== id) return;
          if (frame.exit._tag !== "Success") return fail();
          clearTimeout(timer);
          resolve(frame.exit.value);
        } catch { fail(); }
      };
      if (ws.readyState !== WebSocket.OPEN) return fail();
      ws.send(JSON.stringify({ _tag: "Request", id, ...send, headers: [] }));
    });
  }
  try { await wait(); } catch (error) { ws.close(); throw error; }
  return { call: (tag: string, payload: object) => wait({ tag, payload }), close: () => ws.close() };
}

export async function liveHistory(paths: TargetPaths, workspace?: string, apply = false, reviewed?: LiveProject) {
  if (apply && !workspace?.trim()) throw safetyError("Live writes require one explicit workspace.");
  if (workspace !== undefined && !workspace.trim()) throw safetyError("Live workspace cannot be empty.");
  const before = readTarget(paths);
  const rpc = await connect(paths, apply);
  try {
    const result = scan.parse(await rpc.call("agentSessions.scan", {}));
    const projects: LiveProject[] = [];
    for (const row of result.candidates) {
      if (!row.projectId || !row.threadCount || (workspace && canonicalPath(row.path) !== canonicalPath(workspace))) continue;
      const matches = before.projects.filter((p) => canonicalPath(p.root) === canonicalPath(row.path));
      if (matches.length !== 1 || matches[0]?.id !== row.projectId) continue;
      projects.push({ ...row, projectId: row.projectId, title: matches[0].title });
    }
    const preview = { projects, truncated: !!result.truncated, warning: liveWarning };
    if (!apply) return preview;
    const project = projects[0];
    if (result.truncated || projects.length !== 1 || !project || (reviewed && JSON.stringify(reviewed) !== JSON.stringify(project))) {
      throw safetyError("Live selection changed, missing, ambiguous or truncated. Rescan before importing.");
    }
    const { projectId, path } = project;
    const prior = readTarget(paths, projectId).history;
    const reply = counts.parse(await rpc.call("agentSessions.import", { projectId, expectedWorkspaceRoot: path }));
    const after = readTarget(paths, projectId).history;
    const previous = new Map(prior.map((row) => [row.id, row]));
    const updated = after.filter((row) => {
      const old = previous.get(row.id);
      return old && (old.messages !== row.messages || old.updated !== row.updated);
    }).length;
    return { ...preview, result: { ...reply, observedUpdatedThreads: updated, nativeThreads: after.length } };
  } finally { rpc.close(); }
}

export function liveSummary(result: { importedCount: number; skippedCount: number; observedUpdatedThreads: number; nativeThreads: number }) {
  return `${result.importedCount} imported · ${result.observedUpdatedThreads} existing threads changed · ${result.skippedCount} skipped · ${result.nativeThreads} native imports in project`;
}
