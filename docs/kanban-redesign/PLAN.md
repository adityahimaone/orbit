# Kanban redesign: plan

Status: proposal for review. Nothing here is built. UX is in [DESIGN.md](DESIGN.md).
Audited at `main` `af4fcae` (30 Dec 2026).

## 1. What exists

| Area | Today |
| --- | --- |
| Board | `web/src/pages/Kanban.tsx`, `parts/KanbanColumn.tsx`: 8 status columns (`web/src/kanban.ts`), drag, search, label and priority filters, keys C / / J K. |
| Task detail | `parts/KanbanDetail.tsx`: side panel with Run, Task, Activity. |
| Run output | `parts/KanbanRun.tsx`: text and tool lines, plan, checks; long poll of `runs/:id/log`; 10 runs listed per card. |
| Review | `parts/KanbanShip.tsx`: unified diff, per-file checkbox, line notes folded into one comment (max 4,000 chars), approve, reject, discard, push. |
| API | `worker/src/modules/kanban.ts`, `worker/src/runs.ts`; agent tools in `kanban-tools.ts`. |
| Data | D1: `boards`, `cards`, `runs`, `card_events`, `card_comments`, `card_deps`, `card_files`. Run output lives in the storage of the computer's `LinkHub` Durable Object (`link.ts`), deleted when the card is. |
| Change signal | One revision number (`meta.rev`) plus the `BoardHub` socket. On a change the page reloads **every** subscribed path (`web/src/live.ts`). |
| Computer | `internal/link`: worktree and branch `sy/<card>` per **card** (`worktree.go`), diff of the worktree against its base, veil for office folders (`veil.go`), keep or discard (`runs.go`). |

Useful pieces to keep: base commit already recorded, hooks disabled for git calls, passkey on run and approve,
one active run per card, the veil, the local review server (`review.go`), the progress tool for plans.

## 2. The "0 files" bug

Investigated on the owner's computer. **Antigravity did edit the worktree**: the change is there, staged. The
problem is between the computer and the page, and it is not specific to Antigravity.

| # | Finding | Certainty |
| --- | --- | --- |
| A | `git.run` keeps the first 512 KB of output (`maxDiff`). The first file in path order was a generated build-info file with a ~524 KB diff, so the source file that was really edited is **missing from the diff**. | Reproduced from the run's saved diff |
| B | `veil.bare` drops the "the diff goes on" marker, so the page treats a cut diff as complete and offers to approve. Approving keeps every change, including files that were never shown. | Reproduced |
| C | Orbit's counters for the run say 1 added line, no files, no removed line. The pieces holding the file header and the `-` line never reached storage, so the page has diff text without a header: `0 files`. | Stored counters |
| D | Likely cause of C: `LinkHub.events()` awaits D1 before it reads the last stored `seq`. Messages of one run can overtake each other there, and an overtaken message is filtered as "already seen" and acknowledged. A diff over 16 KB arrives as many messages at once. | From the code; **needs a failing test** |
| E | `about()` does not read Antigravity's `Path` argument, so its file reads and edits show no file name. | Seen in the run log |
| F | The board tile shows `card.harness`; the result belongs to `run.harness`. | Seen in code and data |

Not explained: why the button that reads the changes from the computer left `0 files`. With the current program it
should show the one (cut) file. Phase 0 covers it with a browser test.

Live reproduction with a new run was not possible: the Antigravity account answers 403 (service disabled).

### Fixes (Phase 0)

1. `LinkHub`: handle one run's messages in order (a per-run promise chain); write output keyed by `seq` before any
   D1 call; acknowledge only what is stored without gaps.
2. Build the change list from `git diff --cached --numstat -z <base>` (with `--no-renames`), separate from the
   patches. Fetch each patch per file with its own cap, so one file can never push out another.
3. The veil passes the change list (paths and counts) and `complete: false` when anything was cut.
4. Approval is refused while the list is incomplete.
5. Keep a snapshot commit at `refs/orbit/snap/<run>` before any keep or discard.
6. `about()` reads `Path`. The tile reads the run.

### Harness test matrix

Fake harness scripts in CI (`internal/link`), one per output format, plus one manual live pass per harness before
a release. Harnesses: **agy, Claude Code, DSH, Command Code**.

| Case | Expected |
| --- | --- |
| Edit one file | 1 file, right counts, file name on the tool line |
| New, deleted, renamed, binary file | Listed with its kind |
| Large generated file sorting before a small edit | Both listed; large one collapsed |
| Total diff over 512 KB and over 1 MB | List complete; patches load per file |
| Harness commits its own work | Still listed (compared with base) |
| Harness writes outside the worktree | Flagged; main checkout unchanged |
| No change | "No changes", complete |
| Stopped, stalled, timed out | Partial changes listed |
| Office-local folder | Names and counts only reach the hub |
| Messages delivered out of order | Nothing lost |
| Resume | Session continues in the new run directory, or a clear fallback |

Manual only: Antigravity reported `permission_mode: always-proceed` even when started with `--mode accept-edits`.
Check what each harness reports against what `link.json` allows, and show a mismatch on the run.

## 3. Where data lives

| Data | Store | Why |
| --- | --- | --- |
| Tasks, runs, milestones, review items, merge queue | D1 | Small, queried across tasks |
| Live events of a running run | Durable Object SQLite, one row per flush | No D1 reads while watching |
| Finished run: events (gzip NDJSON), patches, check logs, artifacts | R2 | Large, read rarely |
| Office-local code, patches, agent words, comment text | The computer only | Never leaves it |

R2 is enabled on the account but not bound in `worker/wrangler.jsonc`: this adds one bucket and a binding
(question 2), behind one `blobs` interface.

## 4. Schema and migrations

Additive only, numbered after `0061`, one statement per line, safe to run again where SQLite allows it (the last
index migration had to be made re-runnable).

```sql
-- 0062_runs_identity.sql
ALTER TABLE runs ADD no INTEGER NOT NULL DEFAULT 0;          -- 1, 2, 3 per card
ALTER TABLE runs ADD parent TEXT NOT NULL DEFAULT '';        -- run this one follows
ALTER TABLE runs ADD cause TEXT NOT NULL DEFAULT '';         -- start|retry|changes|answer
ALTER TABLE runs ADD base_sha TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD head_sha TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD outcome TEXT NOT NULL DEFAULT '';       -- approved|merged|applied|pr|discarded|superseded
ALTER TABLE runs ADD changes TEXT NOT NULL DEFAULT '';       -- {files:[{p,a,d,kind}],complete}, max 500 paths
ALTER TABLE runs ADD risk TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD blob TEXT NOT NULL DEFAULT '';          -- R2 prefix
ALTER TABLE runs ADD expires_at INTEGER NOT NULL DEFAULT 0;
CREATE INDEX IF NOT EXISTS runs_time ON runs (started_at, id);
CREATE INDEX IF NOT EXISTS runs_created ON runs (created_at, id);
-- 0063_card_face.sql
ALTER TABLE cards ADD face TEXT NOT NULL DEFAULT '';         -- what the tile shows, written at state changes
-- 0064_milestones.sql
CREATE TABLE IF NOT EXISTS run_milestones (card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, at INTEGER NOT NULL, run_id TEXT NOT NULL, kind TEXT NOT NULL, data TEXT NOT NULL DEFAULT '', PRIMARY KEY (card_id, at, run_id, kind)) WITHOUT ROWID;
-- 0065_review.sql
CREATE TABLE IF NOT EXISTS review_items (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE, path TEXT NOT NULL, hunk TEXT NOT NULL DEFAULT '', line INTEGER NOT NULL DEFAULT 0, reason TEXT NOT NULL DEFAULT '', body TEXT NOT NULL DEFAULT '', sent_in TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS review_items_run ON review_items (run_id);
-- 0066_merge_queue.sql
CREATE TABLE IF NOT EXISTS merge_queue (id INTEGER PRIMARY KEY, machine TEXT NOT NULL, workspace TEXT NOT NULL, run_id TEXT NOT NULL UNIQUE REFERENCES runs(id) ON DELETE CASCADE, target TEXT NOT NULL, state TEXT NOT NULL, code TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS merge_queue_open ON merge_queue (machine, workspace, id) WHERE state IN ('waiting', 'merging');
```

Backfill: `no` by `created_at`; `face` from the latest run; milestones from `card_events`; old runs keep
`blob = ''` and show their Durable Object output while it exists.

`card_events` stays the task's history. The security module's link to cards is untouched.

## 5. API (under `/api/m/kanban`)

| Route | Change |
| --- | --- |
| `GET boards/:id` | Cards with `face`; no `runs` join. Done/Failed: 30 plus `?done_before=` |
| `GET needs` | New: asks, questions, reviews |
| `GET timeline?from&to&cursor&limit` | New: tasks, runs, milestones in the range |
| `GET cards/:id` | Task, runs (summary), comments |
| `GET cards/:id/history?before&limit` | Milestones and card events, cursor |
| `GET runs/:id/events?before&limit`, `?after` | Replaces `log`; live from the object, finished from R2 |
| `GET runs/:id/changes`, `runs/:id/patch?path` | New; immutable, cacheable by `head_sha` |
| `GET runs/:id/checks/:n/log`, `artifacts/:name` | New |
| `POST cards/:id/review` | Draft comments and viewed marks |
| `POST cards/:id/request-changes` | Reasons, note, items; starts the next run (passkey) |
| `POST cards/:id/approve` | `{run, head, files?, hunks?, then: keep|pr|merge|apply}` (passkey) |
| `POST cards/:id/discard` | As now (passkey) |
| `POST/DELETE queue` | Merge queue (passkey) |

`runs`, `run`, `stop`, `answer`, `allow`, `deny`, `peek`, `open`, `push`, `reject` stay until their view is replaced.
Agent tools keep their names; `kanban_run_log` gains a cursor. Agents never approve, merge or apply.

## 6. orbit-link

`hello` sends `features: ["run-branch", "changes", "blobs", "review-v2"]`. The hub uses the old path for a computer
without them, so hub and computers can be updated in either order.

| Message or event | Content |
| --- | --- |
| `run` (to computer) | adds `no`, `parent`, `from_sha`, `feedback` |
| `started` | adds `branch`, `base_sha` |
| `changes` (new, replaces `diff`) | list with counts, `complete`, `head_sha`, risk facts |
| `blob` (new) | `{kind, name, part, parts, data}`, under the 2 MB frame limit; not used by office folders |
| `alive` (new) | last harness line, at most every 15 s; kept in the object, never written to D1 |
| `review` actions | `approve{files,hunks,head}`, `merge`, `apply`, `pr`, `enqueue`, `cleanup` |
| Local review server | adds per-file patch, hunk approval, comment store; same ticket and origin checks |

**Workspaces.** Branch `orbit/<card>/<run>` and a worktree per run; `base_sha` recorded. A "request changes" run
starts from the parent's snapshot. Existing `sy/<card>` trees are finished the old way. Hunk approval builds a
patch of the chosen hunks, applies it with `git apply --cached` on a temporary index, commits to the run branch.

**Final actions.** Never push to a default branch, never force (as now).
- *PR:* `gh pr create` on the computer if signed in, else the compare link. Office folders: manual only.
- *Merge:* in a temporary worktree. If the target is checked out in the main checkout, require it to be clean.
- *Apply:* `git apply --3way --check` first; refuse on overlap with uncommitted work. It only changes the working tree.

**Conflicts and queue.** Two open runs in one workspace that list the same path get a "Conflict" chip
(path overlap; a trial merge confirms it when queued). The queue merges one at a time, reruns the checks, and stops
on the first failure.

**Cleanup.** Worktree removed after merge, apply or discard, or 7 days after the run ended without a decision.
Snapshot ref, change list, patches and events remain. Never removed: a tree with an active run.

**Phase 2 of isolation (designed, not built):** per-run port block and env file written from a template in
`link.json`, variables `ORBIT_PORT_BASE` and `ORBIT_RUN_ID`, released with the worktree. Secrets are referenced by
name, never copied by Orbit.

## 7. D1 budget

Free plan, per day: **5 million rows read, 100,000 rows written** (reset 00:00 UTC). Durable Object SQLite has its
own 5 million / 100,000. R2 free, per month: 10 GB, 1 million class A, 10 million class B.

This plan builds on PR 93 and 94 (indexes, shared reads, fewer revision bumps) and keeps their rules. Changes to
shared code (`registry.ts`, `live.ts`) go in small separate PRs, rebased on any open D1 work.

**Today (estimated from query shapes, not measured).** Board load reads about `2 × cards + 3 × runs on the board`.
`GET runs` scans all runs for its "recent" list. While a run works, the revision moves as often as every 8 s and
each move reloads every open path. At 200 cards, 600 runs and one board watched for 8 hours that is of the order of
9 million rows, over the cap on its own. Real size today is tiny (4 cards, 4 runs), so this is growth risk.

**Targets**, assuming a heavy day: 200 tasks, 50 runs, 3 visible tabs for 8 hours.

| Feature | Rows read | Rows written | Phase |
| --- | --- | --- | --- |
| Out-of-order fix, change list | no change | about 2 per run | 0 |
| Board load (`face`) | about 200 per load | about 8 per run for `face` | 1 |
| Live updates | only the changed card (1–3) per state change | 0 for heartbeats and progress | 1 |
| Needs you | about 20 per load | 0 | 1 |
| Changes and review | 2–10 per open (patches from R2) | 1 per comment | 2 |
| Task history, events | 1–60 per page | about 10 milestones per run | 3 |
| Timeline | at most about 150 per page | 0 | 4 |
| Queue and cleanup | open entries only | about 6 per run | 5 |
| **Day total** | **under 200,000 (4 % of cap)** | **under 4,000 (4 %)** | |

**Durable Object writes are the tighter limit.** Today a flush every 2 s writes up to three keys (cursor, events,
progress), so 50 ten-minute runs can approach the 100,000 cap, before deletes. Target: one row per flush, cursor and
progress kept with it, a 5 s flush while nobody watches, rows deleted after upload: at most 400 writes per
ten-minute run, 20,000 a day (Phase 3; the Phase 0 fix must not add writes). R2: under 20 writes per run; about 0.5 GB a month at 300 KB per run.

**Rules**
- `BoardHub` sends `{card, rev}`; the page refetches that card only. No 3-second polling.
- Progress and heartbeat travel over the socket from the object; D1 is written on state changes only.
- Every list is cursor-paged; every new query has an `EXPLAIN QUERY PLAN` test that fails on a table scan.
- A counter of `meta.rows_read` per route in development, and before/after numbers in each PR.

**Retention** (defaults): raw events 30 days, patches and logs 90 days, artifacts 30 days, then an R2 lifecycle
rule or the hourly clean-up removes them. Task, run, milestone and audit rows stay. A rollup per run (tool counts,
phase durations, tokens, cost) is written into the run when it ends.

## 8. Phases

Each phase is one or a few PRs, deployable alone, merged only with the owner's approval.

| Phase | Scope | Exit criteria |
| --- | --- | --- |
| **0. Truthful changes** | Section 2 fixes and test matrix; run harness on the tile | Failing test for D written first and then passing; a 2-file run with a 600 KB generated file shows both files; approve refused on an incomplete list |
| **1. Mission board** | 0062–0064, run branches, `face`, new columns, lanes, filters, stuck, Needs you, scoped updates | Two parallel runs in one repo do not collide; main checkout untouched; board load under 300 rows with 200 cards |
| **2. Review** | Changes tab, per-file and per-hunk approval, comments, structured request-changes, risk summary, final actions, R2 blobs | Review and approve a 10-file run by keyboard only; unselected work recoverable; office code never in hub storage (test) |
| **3. Task workspace** | Task page, history, grouped tool calls, checks, artifacts, workspace tab, compaction, retention | A 5,000-event run opens in under 1 s; no page over 100 events |
| **4. Timeline** | Gantt view, zoom, milestones, detail panel | A 38 s run visible at Weeks zoom; full keyboard use |
| **5. Queue and cleanup** | Conflict detection, merge queue, TTL | Two conflicting runs are flagged before merge; queue stops on a failing check |
| Later | Env and port isolation | Separate design |

Every phase: tests for permission and audit logic, `en` and `id` strings, the checks in `CLAUDE.md`, the JS budget,
screenshots at 1440 and 390. New writes (merge, apply, PR, queue) are recorded in the audit log, need the passkey,
and obey the pause switch and module switch.

### What was built, and what was not

Built together in one PR, without the new tables (runs keep their facts in `runs.progress`) and without R2:
the Phase 0 fix, the board, Needs you, the timeline, the review view (hunks, split view, risk summary, reasons),
a branch per run with kept results and expiring worktrees, merge/apply/pull request, the queue, the card tabs,
and retention of run output. Differences from the plan:

- One worktree per card with a branch per run, not a worktree per run: harnesses find their session by folder.
- The merge queue runs in the open page, one card at a time.
- Line notes are kept until you send the work back; they are not stored as comments on lines.
- Generated files are folded but stay ticked, so a lockfile is not dropped by accident.

Not built: screenshots as run artifacts, the R2 blob store, per-run tables and event pagination beyond the
existing one, scoped live updates per card, and env/port isolation.

## 9. Risks

| Risk | Answer |
| --- | --- |
| Resume needs the same directory in some harnesses; a worktree per run changes it | Spike per harness in Phase 1. Fallback: start a fresh session with the history summarised, and say so |
| Disk use of many worktrees with installed dependencies | TTL, a per-workspace limit of kept trees, size shown in Workspace |
| Hunk patches fail to apply | Built from the same snapshot; refused with "reload" if `head` moved |
| Old computers and new hub | Feature list in `hello` |
| Antigravity account disabled | Its live tests wait; fake-harness tests do not |
| R2 adds a dependency outside the D1 backup | Diffs are also in git on the computer; loss affects history only |
| Passkey on every approval slows review | Keep for now; see question 6 |

## 10. Open questions

Blocking, each with the default used if you only say "ok":

1. **Phase 0 first, as its own PR, before the redesign?** Default: yes.
2. **Add an R2 bucket for diffs and logs?** Default: yes; otherwise Durable Object storage behind the same
   interface.
3. **Office-local runs: rich review only in a browser on the computer that ran them?** Default: yes, code never
   reaches the hub.

Can wait:

4. Should generated files start unselected for approval? Default: yes, with a visible note.
5. Keep undecided worktrees 7 days? Default: yes.
6. One passkey confirmation for several approvals within 5 minutes? Default: no.
7. Create PRs with `gh` on the computer? Default: yes where signed in.
