# Native history import experiment

Tested with T3 Code v0.1.18 (54edf6af83e72fefa86c2977afdd762b9075101c)
on macOS. This experiment underpins the project-wide `live` command and interactive flow.
Keep the existing closed-runtime guard for direct database writes.

## Reproduction

1. Use a fresh temporary HOME, T3CODE_HOME and CODEX_HOME, an empty Git
   workspace and a loopback-only T3 server with an explicit base directory.
   Register the workspace with the bundled T3 CLI. Verify the runtime origin
   and workspace root before issuing any authenticated request.
2. Write one synthetic Codex rollout under sessions/YYYY/MM/DD using a unique
   UUID, a session_meta record with that UUID and cwd, a user_message event
   and an assistant response_item. Use current timestamps.
3. Issue a five-minute session on the isolated server with only
   orchestration:read and orchestration:operate. Exchange the bearer in memory
   via POST /api/auth/websocket-ticket/rpc and open /ws with
   orchestrationProtocol=2 and wsTicket. Never log the token or ticket.
4. Send JSON RPC frames with _tag=Request, unique string id, tag, payload
   and an empty headers array. Call agentSessions.scan with an empty object,
   then agentSessions.import with projectId and expectedWorkspaceRoot.
5. Repeat the import, append a second synthetic exchange, rescan, and import
   twice. Try a mismatched expectedWorkspaceRoot. Inspect the V2 projections
   read-only and stop the isolated server.

| Operation | importedCount | Stored messages |
| --- | ---: | ---: |
| Initial import | 1 | 2 |
| Repeat | 0 | 2 |
| Import after external append | 0 | 4 |
| Repeat | 0 | 4 |
| Wrong root | RPC failure | 4 |

The same native thread contained both user/assistant pairs in order.
The provider resume cursor referenced the synthetic Codex UUID. No provider
run was started. Actual model continuation was not tested.

## Implications

- Verify history separately. The counter reports newly created threads and
  can stay zero on a successful update. Scan candidates marked alreadyImported
  can still have unimported sessions.
- The RPC is project-wide. It cannot honor a per-session or provider filter.
  A fresh scan matters because the candidate list is cached.
- The [scanner](https://github.com/pingdotgg/t3code/blob/v0.1.18/apps/server/src/project/AgentSessionScanner.ts)
  applies a 30-day recent window, transcript budgets and a 200-message cap.
  Its cwd selection can differ from t3-import after a move.
- The [importer](https://github.com/pingdotgg/t3code/blob/v0.1.18/apps/server/src/project/AgentSessionImporter.ts)
  guards threads with runs and can recreate deleted imports. Reconcile native
  provider IDs, check existing ledger entries and preview scope before any
  production integration. This experiment used only synthetic, run-less threads.
