import Database from "better-sqlite3";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { canonicalConversation, createTarget } from "./helpers.js";
import { importConversations } from "../src/target/importer.js";
import { syncConversations } from "../src/target/sync.js";
import { validateTargetDatabase } from "../src/target/schema.js";

let root: string;
let previousLedger: string | undefined;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "t3-v0110-"));
  previousLedger = process.env.T3_IMPORT_DATA_DIR;
  process.env.T3_IMPORT_DATA_DIR = join(root, "ledger");
});
afterEach(() => {
  if (previousLedger === undefined) delete process.env.T3_IMPORT_DATA_DIR;
  else process.env.T3_IMPORT_DATA_DIR = previousLedger;
  rmSync(root, { recursive: true, force: true });
});
const citation = `[Assistant quote](t3-citation://v1/local/thread/message?${new URLSearchParams({ text: "lighthouse guides ships", comment: "searchable commentary", start: "0", end: "22", prefix: "", suffix: "" })})`;
function verifySearch(db: Database.Database) {
  expect(db.prepare("SELECT search_text FROM orchestration_v2_projection_messages WHERE role='assistant' AND search_text IS NOT NULL").all()).toEqual([{ search_text: "lighthouse guides ships\nComment: searchable commentary" }]);
  expect(db.prepare("SELECT COUNT(*) n FROM orchestration_v2_message_search WHERE orchestration_v2_message_search MATCH 'commentary'").get()).toEqual({ n: 1 });
}
function verifyCounts(db: Database.Database) {
  const actual = db.prepare("SELECT thread_id,run_key,item_count FROM orchestration_v2_projection_turn_item_counts ORDER BY thread_id,run_key").all();
  const expected = db.prepare("SELECT thread_id,COALESCE(run_id,'') run_key,COUNT(*) item_count FROM orchestration_v2_projection_turn_items GROUP BY thread_id,run_id ORDER BY thread_id,run_key").all();
  expect(actual).toEqual(expected);
}
function verifyThreadCounts(db: Database.Database) {
  const actual = db.prepare("SELECT thread_id,item_count FROM orchestration_v2_projection_thread_item_counts ORDER BY thread_id").all();
  const expected = db.prepare(`
    SELECT items.thread_id, COUNT(*) item_count
    FROM orchestration_v2_projection_turn_items AS items
    WHERE items.run_id IS NULL OR EXISTS (
      SELECT 1 FROM orchestration_v2_projection_runs AS runs WHERE runs.run_id = items.run_id
    )
    GROUP BY items.thread_id ORDER BY items.thread_id
  `).all();
  expect(actual).toEqual(expected);
}
it.each([
  { source: 80, migration: 81, directory: "t3-v019" },
  { source: 80, migration: 96, directory: "t3-v0110" },
  { source: 96, migration: 102, directory: "t3-v0111" },
  { source: 102, migration: 117, directory: "t3-v0112" },
  { source: 117, migration: 119, directory: "t3-v0113" },
  { source: 119, migration: 130, directory: "t3-v0114" },
  { source: 130, migration: 133, directory: "t3-v0115" },
  { source: 133, migration: 135, directory: "t3-v0116" },
  { source: 135, migration: 164, directory: "t3-v0117" },
  { source: 164, migration: 185, directory: "t3-v0118" },
])("upgrades populated schema $source to $migration and preserves searchable history through sync", async ({ source, migration, directory }) => {
  const paths = createTarget(root, source);
  const conversation = canonicalConversation(root);
  conversation.threads[0]!.turns[0]!.assistant[0]!.text = citation;
  if (migration === 135) {
    conversation.threads[0]!.turns[0]!.user.text = String.raw`Inspect [posts.\$postId\_x.tsx](https://example.test/source)`;
  }
  if (migration >= 164) {
    conversation.threads[0]!.turns[0]!.user.text = "Inspect 東京";
  }
  if (migration === 185) {
    conversation.threads[0]!.turns[0]!.user.text += String.raw` escaped\_value`;
  }
  await importConversations([{ conversation, resume: true }], paths, { dryRun: false, resume: true });
  const before = new Database(paths.dbPath);
  const messages = before.prepare("SELECT message_id,payload_json FROM orchestration_v2_projection_messages ORDER BY message_id").all();
  if (source === 117) {
    before.prepare(`
      INSERT INTO workflow_runs (run_id, workflow, version, engine_tag, idempotency_key, title, status, started_at, updated_at)
      VALUES ('test-run', 'test-workflow', 1, 'engine', 'test-key', 'Existing workflow', 'completed', '2026-01-01', '2026-01-01')
    `).run();
  }
  const events = before.prepare("SELECT * FROM orchestration_events ORDER BY sequence").all();
  before.close();
  const runtime = await import(new URL(`../vendor/${directory}/runtime.mjs`, import.meta.url).href);
  await runtime.createSchema(paths.dbPath);
  const db = new Database(paths.dbPath);
  try {
    expect(validateTargetDatabase(db).migration).toBe(migration);
    expect(db.prepare("SELECT message_id,payload_json FROM orchestration_v2_projection_messages ORDER BY message_id").all()).toEqual(messages);
    expect(db.prepare("SELECT * FROM orchestration_events ORDER BY sequence").all()).toEqual(events);
    verifySearch(db);
    if (migration === 135) {
      expect(db.prepare("SELECT search_text FROM orchestration_v2_projection_messages WHERE role='user'").get())
        .toEqual({ search_text: "Inspect posts.$postId_x.tsx" });
      expect(db.prepare("SELECT COUNT(*) n FROM orchestration_v2_message_search WHERE orchestration_v2_message_search MATCH ?")
        .get('"posts.$postId_x.tsx"')).toEqual({ n: 1 });
    }
    if (migration >= 164) {
      expect(db.prepare("SELECT COUNT(*) n FROM orchestration_v2_message_cjk_search WHERE orchestration_v2_message_cjk_search MATCH '東京'").get()).toEqual({ n: 1 });
    }
    if (migration === 185) {
      expect(db.prepare("SELECT search_text FROM orchestration_v2_projection_messages WHERE role='user'").get())
        .toEqual({ search_text: "Inspect 東京 escaped_value" });
    }
    if (migration >= 96) {
      verifyCounts(db);
      db.prepare("UPDATE projection_projects SET has_custom_title=1").run();
    }
    if (migration >= 102) verifyThreadCounts(db);
    if (migration >= 117) {
      expect(db.prepare("SELECT tracked_folders_json FROM projection_projects").all()).toEqual([{ tracked_folders_json: "[]" }]);
      db.prepare("UPDATE projection_projects SET tracked_folders_json=?").run('["docs"]');
    }
    expect(db.pragma("integrity_check", { simple: true })).toBe("ok");
    expect(db.pragma("foreign_key_check")).toEqual([]);
  } finally { db.close(); }
  conversation.threads[0]!.title = "After upgrade";
  if (migration >= 102) {
    const thread = conversation.threads[0]!;
    const nextTurn = structuredClone(thread.turns[0]!);
    nextTurn.id = "turn-2";
    nextTurn.user.sourceId = "user-2";
    nextTurn.assistant[0]!.sourceId = "assistant-2";
    nextTurn.assistant[0]!.text = "Fresh answer after upgrade";
    nextTurn.activities = [];
    thread.turns.push(nextTurn);
  }
  expect((await syncConversations([{ conversation }], paths, { dryRun: false })).status).toBe("synced");
  expect((await syncConversations([{ conversation }], paths, { dryRun: false })).status).toBe("up-to-date");
  const synced = new Database(paths.dbPath);
  try {
    verifySearch(synced);
    if (migration >= 102) {
      expect(synced.prepare("SELECT COUNT(*) n FROM orchestration_v2_projection_messages").get()).toEqual({ n: 4 });
      verifyThreadCounts(synced);
    }
    if (migration >= 164) {
      expect(synced.prepare("SELECT COUNT(*) n FROM orchestration_v2_message_cjk_search WHERE orchestration_v2_message_cjk_search MATCH '東京'").get()).toEqual({ n: 2 });
    }
    if (migration >= 117) {
      expect(synced.prepare("SELECT tracked_folders_json FROM projection_projects").all()).toEqual([{ tracked_folders_json: '["docs"]' }]);
    }
    if (migration === 119) {
      expect(synced.prepare("SELECT run_id, title, subject_json FROM workflow_runs").all())
        .toEqual([{ run_id: "test-run", title: "Existing workflow", subject_json: null }]);
      expect(synced.prepare("SELECT * FROM workflow_pool_places").all()).toEqual([]);
    }
    if (migration >= 96) {
      verifyCounts(synced);
      expect(synced.prepare("SELECT has_custom_title FROM projection_projects").all()).toEqual([{ has_custom_title: 1 }]);
    }
  } finally { synced.close(); }
});
