# Kanban redesign: plan

Companion to [DESIGN.md](DESIGN.md). Nothing here is implemented. Each phase is one or a few pull requests, each
deployable on its own, and merged only on the owner's approval.

## Phases

| Phase | Scope | Exit criteria | Computer update |
| --- | --- | --- | --- |
| 0. Trust what is shown | Changes capture per harness, diff prefixes, run identity on the card, no destructive partial approve | Test matrix green for every harness that can run; a run with edits never shows an empty diff without a warning | orbit-link |
| 1. Runs and events | Schema, protocol 3, event coalescing and archive, per-run worktree, push + delta updates | Two runs in one repository do not collide; main checkout untouched; D1 and Durable Object usage within the budget below, measured | orbit-link |
| 2. Review and approve | Task page, Changes with file and hunk selection, comments, request changes, risk summary, Needs you | Review and approve a 5-file run with the keyboard only; nothing unselected is lost; office review works on its computer and sends no lines | orbit-link |
| 3. Land the work | Create PR, merge queue, apply, conflict warnings, cleanup and retention | Two overlapping runs are flagged before merge; a failed merge leaves every checkout as it was | orbit-link |
| 4. Board | Six columns, lanes, filters, stuck and heartbeat | 300 cards scroll smoothly; a running card updates without a D1 read | no |
| 5. Timeline | Gantt view, per-task history polish | 38 s run visible at every zoom; keyboard only; phone list | no |
| Later | Ports and env per workspace; agents comparing runs of one task | | |

Order follows the decided priority: Needs you and review come before the board and the timeline.

### Phase 0: changes capture

1. `agy`: add `--add-dir <worktree>` (orbit-link's own path, never from Orbit). Confirm with a live run whether the
   permission mode also needs a change; do not widen a folder's permission silently.
2. All git diffs: add `--src-prefix=a/ --dst-prefix=b/`, and test with `diff.mnemonicprefix` and `diff.noprefix` set.
3. Guard: a run that ends ok with edit tool calls and no changes gets code `no_changes_captured`; an edit path
   outside the worktree gets `wrote_outside`. Both show on the card.
4. Failing to compute a diff shows its code, never an empty section.
5. Card tile and Runs list show the run's harness and model; the card's target shows as "Next run" when it differs.
6. Partial approve saves the left-out changes to `refs/orbit/left/…` before the worktree is removed.
7. Office run that produced the report: read its local log and confirm which fault it hit (in progress; results go
   in the pull request).

**Test matrix.** Each cell runs a real harness in a throwaway repository; CI covers the same cases with fake
harnesses that write the same stream formats.

| Case | Claude Code | agy | DSH | Command Code |
| --- | --- | --- | --- | --- |
| Edit an existing file | ☐ | ☐ | ☐ | ☐ |
| Create, delete, rename | ☐ | ☐ | ☐ | ☐ |
| Binary file, large diff (> 512 KB) | ☐ | ☐ | ☐ | ☐ |
| Permission `default` (edit refused: says so) | ☐ | ☐ | ☐ | ☐ |
| Permission `accept-edits`, `full` | ☐ | ☐ | ☐ | ☐ |
| Workspace in a subfolder of the repo | ☐ | ☐ | ☐ | ☐ |
| Git config with prefix overrides | ☐ | ☐ | ☐ | ☐ |
| Office local folder: names and counts only | ☐ | ☐ | ☐ | ☐ |
| Stop halfway, resume session in a new worktree | ☐ | ☐ | ☐ | ☐ |

Blocked today: agy (account refused, 403) and, as of 2026-12-29, Command Code (out of credits). Those columns stay
marked unverified until they can run.

## Data model

`cards` stays the Task table and `runs` the Run table; renaming buys nothing and breaks MCP tools. **Event** is not a
D1 table: raw events live with the run (Durable Object while live, R2 afterwards); D1 keeps a rollup on the run row
and a few milestone columns.

```sql
-- one statement per migration where SQLite has no IF NOT EXISTS, so a half-applied deploy can run again
ALTER TABLE runs ADD n INTEGER NOT NULL DEFAULT 0;          -- per task: branch orbit/<task>/<n>
ALTER TABLE runs ADD parent TEXT NOT NULL DEFAULT '';       -- the run it continues
ALTER TABLE runs ADD why TEXT NOT NULL DEFAULT '';          -- start | answer | changes | retry | opinion
ALTER TABLE runs ADD base_sha TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD head_sha TEXT NOT NULL DEFAULT '';
ALTER TABLE runs ADD snapshot TEXT NOT NULL DEFAULT '';     -- hash of the reviewed state
ALTER TABLE runs ADD rollup TEXT NOT NULL DEFAULT '';       -- JSON: files, add, del, tools, plan, checks, risk, phases
ALTER TABLE runs ADD tree TEXT NOT NULL DEFAULT '';         -- active | kept | merged | discarded | expired
ALTER TABLE runs ADD decided_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD merged_at INTEGER NOT NULL DEFAULT 0;
ALTER TABLE runs ADD archive TEXT NOT NULL DEFAULT '';      -- R2 prefix; empty for office runs
ALTER TABLE cards ADD last_run TEXT NOT NULL DEFAULT '';    -- ends the "newest run" subquery
ALTER TABLE cards ADD rev INTEGER NOT NULL DEFAULT 0;
ALTER TABLE boards ADD rev INTEGER NOT NULL DEFAULT 0;

CREATE INDEX IF NOT EXISTS runs_time ON runs (created_at, id);
CREATE INDEX IF NOT EXISTS runs_trees ON runs (machine, workspace) WHERE tree IN ('active', 'kept');
CREATE INDEX IF NOT EXISTS cards_rev ON cards (board_id, rev);

CREATE TABLE IF NOT EXISTS reviews (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  verdict TEXT NOT NULL, reasons TEXT NOT NULL DEFAULT '[]', note TEXT NOT NULL DEFAULT '',
  comments TEXT NOT NULL DEFAULT '[]',  -- [{path, line, side, hunk, reason, body}]; empty for office runs
  next_run TEXT NOT NULL DEFAULT '', at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS reviews_run ON reviews (run_id);
CREATE TABLE IF NOT EXISTS merge_queue (run_id TEXT PRIMARY KEY REFERENCES runs(id) ON DELETE CASCADE,
  machine TEXT NOT NULL, workspace TEXT NOT NULL, target TEXT NOT NULL, state TEXT NOT NULL, code TEXT NOT NULL DEFAULT '',
  queued_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS artifacts (id INTEGER PRIMARY KEY, run_id TEXT NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, key TEXT NOT NULL, at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS artifacts_run ON artifacts (run_id);
```

Backfill: `n` by `created_at` per card, `last_run`, `rollup` from `progress`. Today's tables are tiny (4 cards, 4
runs, 21 events), so it costs a few hundred rows. Old branches `sy/<card>` keep working until they are decided.

## Events and storage

| Data | Live | After the run ends | Kept |
| --- | --- | --- | --- |
| Raw events | Durable Object of the computer, coalesced | gzip JSONL in R2 `runs/<id>/events`; the object's copy deleted after 24 h | 90 days |
| Diff | Sent once at the end | R2 `runs/<id>/diff` + a manifest (files, hunk ids, counts) | 180 days |
| Artifacts | | R2, 5 MB a file, 20 MB a run | 30 days |
| Run row, rollup, reviews | D1 | D1 | Until the task is deleted |
| Worktree | Computer | Removed after keep or merge; else after 14 days | Uncommitted work is first saved to a ref |
| Discarded and left-out refs | Computer | | 30 days |
| Office runs | Computer only (`local/<folder>`) | Never in R2 | 30 days |

Retention is an R2 lifecycle rule plus the existing cron. R2 is already enabled on the account; this adds one bucket
and a binding.

**Coalescing.** The object relays events to open pages from memory and writes storage every 10 s or 64 KB, and at
once for `ask`, `done` and state changes. It confirms to the computer only what it has written, so a restart loses
nothing: the computer sends again.

**Rollup.** At `done` the object computes phases, grouped tool counts, plan, checks and risk once and writes them to
`runs.rollup`. History, board and timeline read only that.

## Protocol (orbit-link 3)

`hello` adds `proto: 3`. Orbit sends new fields only to a computer that says so; older ones keep working as today.

| Direction | Message | Change |
| --- | --- | --- |
| down | `run` | `n`, `parent`, `comments` (personal folders), worktree per run |
| up | `started` | `branch`, `base_sha`, `session` |
| up | `phase` | new: `setup`, `work`, `checks`, with start and end |
| up | `tool` / `tool_end` | `id`, `category` (read, search, edit, command, other), `ok`, `ms` |
| up | `beat` | new, every 30 s: run ids and seconds since last output. Held in memory, never stored |
| up | `changes` | new: manifest with hunk ids, snapshot hash, risk flags. Office: paths and counts |
| down | `review` | `run`, `snapshot`, `action` (keep, pr, merge, apply, discard, restore), `select: [{path, hunks?}]` |
| up | `tree` | state changes: merged, expired, conflict |
| local | `GET/POST 127.0.0.1/review` | office: files, hunks, log, checks; comments are stored here |

Rules that stay: Orbit names a folder, a harness and ids, never a command or a path. orbit-link recomputes the diff
and refuses a decision whose `snapshot` does not match. Selected hunks are applied to a temporary index with
`git apply --cached`, so the worktree is not rewritten.

**Worktrees.** `orbit/<task>/<n>`, one worktree per run, `base_sha` recorded. A run that continues another starts
from that run's head, including its uncommitted work (saved as a commit on the new branch's base); a fresh retry
starts from the task's base branch. Session resume in a new folder: Claude Code finds a session by id from other
directories ([sessions](https://code.claude.com/docs/en/sessions.md)); agy, DSH and Command Code are **not verified**
and fall back to a new session with a written handover. Setup commands run per worktree, which costs time for large
dependency trees (risk below).

**Conflicts and merge.** After each run, Orbit compares its file list with other undecided runs of the same folder
and marks overlaps (from D1 rows, no computer call). Before merging, the computer runs
`git merge-tree --write-tree` (no working tree touched; needs git 2.38). The queue is serial per folder and target:
check, merge, run the folder's checks, move the ref, next. A conflict or failed check stops that item only.

**Phase 2 of isolation (design only).** A run row can hold a slot number; setup and checks would get
`ORBIT_PORT_BASE` and an env file copied from a list in `link.json`. Not built now.

## API

All under `/api/m/kanban`, codes not sentences, decisions need a fresh passkey as today.

| Method and path | Purpose |
| --- | --- |
| `GET boards/:id?since=<rev>` | Without `since`: the board, Done/Failed limited to 30. With it: changed and removed cards only |
| `GET boards/:id/done?cursor=` | Older finished cards |
| `GET needs` | What waits, oldest first, `limit` 50 |
| `GET tasks/:id` | Card, criteria, latest run, counts |
| `GET tasks/:id/runs?cursor=` | 10 a page |
| `GET runs/:id` | Rollup and manifest |
| `GET runs/:id/events?after=&before=&limit=` | Cursor by `seq`, from the object, or from R2 once archived |
| `GET runs/:id/diff?path=` | One file from R2; long-cache by snapshot hash |
| `GET timeline?from=&to=&cursor=` | Run segments and milestones from `runs_time`, 100 rows |
| `POST runs/:id/review` | verdict, reasons, comments, selection, snapshot |
| `POST runs/:id/land` | keep, pr, merge, apply, discard, restore |
| `GET workspaces/:machine/:workspace/trees` | Worktrees and queue |

The old `cards/:id/{approve,reject,discard,push}` stay until Phase 2 ships, then call the new handlers. MCP tools keep
their names; `kanban_run_log` gains `run` and `before`. Agents still cannot approve.

## Live updates

The board must cost nothing while nothing changes.

- `BoardHub` sends small messages: `{run, progress, heartbeat}` for a live card and `{board, rev}` for a change.
  The page patches the card, or asks `?since=`. This changes [ADR 7](../adr/0007-live-pings-over-websocket.md) ("the
  socket carries no data"); a new ADR states what may be on it: ids and numbers of the owner's own cards, never text
  from a harness.
- Progress is no longer written to D1 and no longer moves the global revision.
- The 2-minute refresh asks `?since=`, not for the whole board.

## D1 budget

Caps (free plan): 5,000,000 rows read and 100,000 written a day. Measured on 2026-12-29: about 5.7 M read, before the
cut in [#93](https://github.com/adityahimaone/orbit/pull/93) and [#94](https://github.com/adityahimaone/orbit/pull/94)
(merged; their estimate is about 1.25 M). This plan keeps their rules: the revision moves only for what must show at
once, shared reads are memoised, and every new frequent query is checked with `EXPLAIN QUERY PLAN`.

Assumed day: 20 runs of 10 minutes, 300 cards, 2 tabs open 10 hours, 30 reviews. All numbers are **estimates**.

**Today at that load** the kanban alone could pass the cap: a 10-minute run moves the revision up to about 75 times, each
open tab reads the board again (about 2,500 rows at 300 cards and 600 runs), so 20 runs × 75 × 2 × 2,500 ≈ 7.5 M.

| Feature | Rows read / day | Rows written / day |
| --- | --- | --- |
| Board: full loads (60 × ~600) | 36,000 | 0 |
| Board: deltas and periodic refresh | 5,000 | 0 |
| Run lifecycle, rollup, milestones | 4,000 | 600 |
| Needs you (indexed statuses) | 6,000 | 0 |
| Task page and history | 8,000 | 0 |
| Reviews, comments, merge queue | 2,000 | 300 |
| Timeline (30 opens × ~150) | 5,000 | 0 |
| Retention cron | 1,000 | 100 |
| **Total** | **~67,000 (1.3 % of cap)** | **~1,000 (1 %)** |

Per phase: 0 adds nothing; 1 removes the progress writes and adds about 45,000 read and 700 written; 2 adds about
16,000 read and 300 written; 3 about 1,000 read and 100 written; 4 and 5 about 5,000 read.

**Durable Objects** have their own daily limits of the same size
([pricing](https://developers.cloudflare.com/durable-objects/platform/pricing/)), and exceeding them stops the objects,
so every computer would disconnect. Today a watched 10-minute run can flush every 250 ms, up to about 7,000 rows
written; 20 such runs pass 100,000. With 10 s coalescing it is about 200 a run, about 4,000 a day.

**R2** (free: 10 GB-month, 1 M class A, 10 M class B
[a month](https://developers.cloudflare.com/r2/pricing/)): about 2,500 writes a month; at 2 MB a run compressed and
the retention above, under 4 GB. The bucket shares the allowance with the existing ones.

Each phase ends with a measurement from `d1QueriesAdaptiveGroups` over 24 h, put in its pull request.

## UI work by page

| Page | Files (today) | Phase |
| --- | --- | --- |
| Task page | new `pages/Task.tsx`; splits `KanbanDetail`, `KanbanRun` | 2 |
| Changes review | new parts; replaces `Diff` and `Review` in `KanbanShip`; `rundiff.ts` reads the manifest | 2 |
| Needs you | new `pages/Needs.tsx`; reuses `KanbanQuestion`, asks | 2 |
| Board | `pages/Kanban.tsx`, `KanbanColumn`; lanes, filters, patches from the socket in `live.ts` | 4 |
| Timeline | new `pages/Timeline.tsx`, no chart library | 5 |
| Workspaces | trees and queue added | 3 |

Each UI pull request carries the checklist of [docs/DESIGN.md](../DESIGN.md): screenshots at 1440 and 390, both
themes, keyboard, loading/empty/error, English and Indonesian. The desktop app reads runs through `desk.ts`; its
"needs you" entries link to the task page in Phase 2 (a change in `desktop/` needs a version bump).

## Tests

- Worker: state transitions, passkey on every decision, snapshot mismatch refused, agents cannot decide, delta reads
  return only changes, cursor pages, row counts in `reads.test.ts`.
- orbit-link: hunk selection round trip, left-out ref restores byte for byte, merge leaves a dirty checkout alone,
  office runs send no lines (assert on every outgoing frame), cleanup never removes unsaved work.
- Web: column derivation, selection tri-state, keyboard map, timeline scale at 38 s and 3 weeks.

## Risks

| Risk | Mitigation |
| --- | --- |
| Worktree per run repeats dependency install | Measure; reuse the parent's worktree folder for continuing runs if too slow |
| Harness cannot resume in a new folder | Fallback handover; keep the parent's folder for that harness |
| Hunk selection produces code that does not build | Run the folder's checks on the selected tree before commit; show the result |
| Office content leaks through a new field (comment, risk text, artifact name) | One veil for every outgoing event; test on frames; artifacts off for office |
| Apply or merge surprises the main checkout | ff-only, clean tree required, never `reset` |
| Bundle budget (185.8 of 200 KB) | Everything lazy; highlighter measured before chosen |
| Old computers | Feature flags by `proto`; one line says which to update |
| Antigravity stays unavailable | Ship its fix against fixtures, marked unverified |

## Open questions

The first three change what gets built. Each has a default, used unless you say otherwise.

1. **Office diffs stay on the computer** (your 2026-12-29 rule), so office runs are reviewed only in a browser on that
   computer, and R2 holds nothing of them. **Default: keep it.**
2. **A swimlane "project" is the workspace folder**, not the board. **Default: workspace.**
3. **Antigravity refuses the account.** Do we wait for the appeal before Phase 0 ends? **Default: no; ship the fix
   marked unverified.**
4. Create PR: compare page as today, or `gh` on the computer to open it? Default: compare page.
5. One active run per task, with parallel runs only across tasks? Default: yes; comparing harnesses on one task is
   Later.
6. Retention: events 90 days, diffs 180, artifacts 30, idle worktrees 14. Default: these.
