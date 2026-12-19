import type Database from "better-sqlite3";
import { targetMigration } from "./schema.js";

/** Matches T3 0.1.5 ProjectionStore.getOpenRemoteDelegatedTasks, including owed stops. */
export function openRemoteDelegatedTasks(db: Database.Database, threadId?: string): Array<{ threadId: string; taskId: string }> {
  return db.prepare(`SELECT thread_id threadId, subagent_id taskId
    FROM orchestration_v2_projection_subagents
    WHERE origin='app_owned' AND child_thread_id IS NULL
      AND json_type(payload_json,'$.remoteChild')='object'
      AND (
        json_type(payload_json,'$.result')='null'
        OR (json_extract(payload_json,'$.status') IN ('cancelled','interrupted')
          AND json_type(payload_json,'$.remoteChild.stoppedThere') IS NOT 'true')
        OR json_type(payload_json,'$.remoteChild.stoppedThere')='false'
      )${threadId === undefined ? "" : " AND thread_id=?"}`)
    .all(...(threadId === undefined ? [] : [threadId])) as Array<{ threadId: string; taskId: string }>;
}

/** Terminal app-owned tasks can still owe a completion notification to their parent.
 * Optional delivery metadata is absent on legitimate legacy/native history.
 */
export function pendingSubagentDeliveries(db: Database.Database, threadId?: string): Array<{ threadId: string; taskId: string }> {
  return db.prepare(`SELECT thread_id threadId, subagent_id taskId
    FROM orchestration_v2_projection_subagents
    WHERE origin='app_owned' AND status IN ('completed','failed','cancelled','interrupted')
      AND json_extract(payload_json,'$.completionDelivery.state') IN ('pending','claimed')${threadId === undefined ? "" : " AND thread_id=?"}`)
    .all(...(threadId === undefined ? [] : [threadId])) as Array<{ threadId: string; taskId: string }>;
}

/** Matches T3's delegated-completions recovery candidates. A terminal origin
 * run can still carry a cohort delivery that the server must finish or recover.
 */
export function pendingDelegatedRunDeliveries(db: Database.Database, threadId?: string): Array<{ threadId: string; runId: string }> {
  return db.prepare(`SELECT thread_id threadId, run_id runId
    FROM orchestration_v2_projection_runs
    WHERE json_type(payload_json,'$.delegatedCompletion.delivery')='object'${threadId === undefined ? "" : " AND thread_id=?"}`)
    .all(...(threadId === undefined ? [] : [threadId])) as Array<{ threadId: string; runId: string }>;
}

/** Durable work that T3 resumes after restart. */
export function pendingRecoveryWork(db: Database.Database, threadId?: string): Array<{ threadId: string; key: string }> {
  const migration = targetMigration(db);
  if (migration < 130) return [];
  // Match T3's startup recovery predicate for thread handoffs.
  const handoffs = migration >= 164 ? `
      UNION ALL
      SELECT thread_id threadId, 'handoff:' || updated_at key
      FROM orchestration_v2_projection_threads
      WHERE deleted_at IS NULL AND archived_at IS NULL
        AND (CASE WHEN json_valid(payload_json) THEN json_extract(payload_json, '$.handoff.state') END)
          IN ('pending', 'departing')
    ` : "";
  return db.prepare(`
    SELECT threadId, key FROM (
      SELECT thread_id threadId, 'settle-script:' || settled_at key FROM pending_settle_scripts
      UNION ALL
      SELECT pending_outcome_thread_id threadId, 'scheduled-outcome:' || task_id || ':' || pending_outcome_message_id key
      FROM scheduled_tasks
      WHERE pending_outcome_message_id IS NOT NULL AND last_run_at IS NOT NULL
      ${handoffs}
    )${threadId === undefined ? "" : " WHERE threadId=?"}
  `).all(...(threadId === undefined ? [] : [threadId])) as Array<{ threadId: string; key: string }>;
}
