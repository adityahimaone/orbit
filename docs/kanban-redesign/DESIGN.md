# Kanban redesign: agent mission control (UX)

Status: proposal for review. Nothing here is built. The build order, schema and protocol are in [PLAN.md](PLAN.md).
Follows [docs/DESIGN.md](../DESIGN.md): its scales, colour meanings, component states, loading rules and words.

## 1. Purpose

One place to answer two questions, in this order:

1. **What is waiting for me?** Read the result, decide, move on.
2. **What are the agents doing?** Which run is working, stuck or colliding.

Speed of review and approval comes first. Monitoring reads the same data.

## 2. Model

| Word in the UI | Meaning | Stored as |
| --- | --- | --- |
| Task | What the owner wants done. Has a configuration for its **next** run. | `cards` |
| Run | One attempt by one harness, in its own branch and worktree. Never edited after it ends. | `runs` |
| Event | One thing that happened in a run. | run log (PLAN.md §3) |
| Milestone | The few events worth a mark on a timeline. | `run_milestones` |

A task has many runs: a retry, another harness, or the next turn after "request changes".

**Run identity and task configuration never share a label.** Every harness, model and branch shown next to a
result comes from the run. The task's configuration appears only as `Next: <harness> · <model>`, and only when it
differs from the latest run. (Today the board tile prints the task's harness beside the run's result.)

## 3. Information architecture

```
Kanban
├─ Needs you    /kanban/needs      everything waiting for an answer, an OK or a review
├─ Board        /kanban?b=…        columns by agent state, swimlanes by project
├─ Timeline     /kanban/timeline   one row per task over time
├─ Runs         /kanban/runs       the existing cross-board run list, paged
└─ Task         /kanban/task/:id   full page: Overview · Timeline · Changes · Checks · Artifacts · Workspace
```

The task opens as a page, not a side panel. `Esc` returns to the view it came from, with focus on the same card.
`/kanban?b=…&c=…` links keep working and redirect to the task page.

## 4. Board

Columns are derived from agent state. The stored statuses do not change.

| Column | Holds | Chip when needed |
| --- | --- | --- |
| Backlog | `backlog` | |
| Ready | `todo`, `blocked` | Waits for N tasks; Last run failed |
| Running | `in_progress` | Queued; Computer away; Stuck |
| Needs review | `review` | Conflict |
| Needs input | `waiting_input`, and running tasks with an open permission ask | Question; Permission |
| Done / Failed | `done`, `failed` | Merged, PR open, Applied, Discarded, Failed |

- **Swimlanes:** one per project (the run's workspace; tasks without one go to "No project"). Each lane can be
  folded. Lanes are off when a board has one project.
- **Filters:** search, harness, status, project, label, priority. One row; extra ones fold behind "Filters".
- **Moving:** drag stays. Every card also has "Move to" in its menu, so nothing needs a drag (WCAG 2.5.7).
- **Done / Failed** shows the latest 30 and "Show older".

### Card

```
┌───────────────────────────────────────────┐
│ project · computer                 ⚑ High │
│ Settings form validation                  │
│ ● Antigravity · <model>         run 2     │
│ ⑂ orbit/<task>/<run>                      │
│ ▮▮▮▯  3/4  Running tests                  │
│ 04:25 · heartbeat 12 s ago                │
│ +15 −3 · 2 files       ✓ checks  ⚠ 1 risk │
└───────────────────────────────────────────┘
```

| Field | Rule |
| --- | --- |
| Elapsed | Counted in the browser from the run's start. |
| Heartbeat | Time of the last line from the harness. |
| Stuck | No event for X minutes (default 5, per computer). Amber, with the word "Stuck" and an icon. |
| Changes | From the change list of the run, never counted from diff text. |
| Progress | Completed plan steps / all steps. Without a plan: a working mark and the current tool. |

Unknown is `—`. An incomplete change list says "Changes incomplete", never `0 files`.

## 5. Needs you

One list, oldest first, across boards. Three kinds, each with its action in the row:

1. **Permission:** the command in full; Allow once, Allow for this run, Deny. Expires in 10 minutes and says so.
2. **Question:** the question form, inline.
3. **Review:** title, harness, `+/−`, files, checks, risk count; Open review.

`J`/`K` move, `Enter` opens. After a decision, focus goes to the next item. The navigation badge is this count.

Empty: "Nothing is waiting for you", with a link to the board.

## 6. Task page

Header: title, state pill, a **run picker** (`Run 2 · Antigravity · done · 4 m 25 s`), and the primary action for
the state (Start, Stop, Answer, Review). Everything below the picker belongs to the picked run.

| Tab | Content |
| --- | --- |
| Overview | Description; acceptance criteria as a checklist only the owner ticks; the agent's plan with states; risk summary; comments. |
| Timeline | Per run: phases with duration (queued, setup, working, checks, waiting for you), plan progress, milestones, grouped tool calls, tokens and cost. |
| Changes | Section 7. |
| Checks | Each command, pass or fail, duration, log. Logs load on open. |
| Artifacts | Files the run produced, screenshots, branch, commit, PR link. |
| Workspace | Branch, base commit, how far the base moved, dirty state, expiry, "Open in editor", terminal (only where a terminal is already allowed). |

**Grouped tool calls.** Consecutive calls of one kind become one row: `Read 6 files`, `Ran 3 commands`,
`Edited Field.tsx`. Opening a row lists them. "Raw log" is one button away and pages backwards.

## 7. Changes and approval

```
┌ Files (2) ───────────┬ src/forms/Field.tsx          [Split|Unified] ┐
│ ☑ ▾ src/forms        │ @@ 12,7 +12,19 @@                    ☑ hunk  │
│     Field.tsx  +15 −3│  …diff with syntax colours…                  │
│ ☐ ▾ generated        │  14 +  const busy = loading      💬          │
│     build info  +1 −1│                                              │
├──────────────────────┴──────────────────────────────────────────────┤
│ 1 of 2 files selected · 1 comment   Request changes   Approve…      │
└─────────────────────────────────────────────────────────────────────┘
```

- File tree with a checkbox per file and per folder; a checkbox per hunk. Partial state is shown on the parent.
- Split or unified, remembered. Phones get unified only.
- Large files (over 400 changed lines) and generated files (lock files, build info, minified, snapshots) start
  collapsed with their size and reason. Content loads when opened.
- "Viewed" mark per file, and a count.
- Comments attach to a line or hunk. They are drafts until sent with "Request changes".
- **Request changes:** reasons as chips (Bug, Missing tests, Wrong approach, Style, Scope, Other), a note, and the
  draft comments. Sending starts the next run from this run's result, with the feedback as structured input.
- **Risk summary** (rules, no model), each line linking to its file:
  sensitive paths touched (auth, secrets, CI, deploy, permissions); migrations; new dependencies; tests deleted or
  skipped; checks failing; generated or very large files; conflict with another run.
- **Approve** keeps the selection as a commit on the run branch. The dialog then offers one final action:
  Create PR, Merge, Apply to main workspace, or Keep the branch only. **Discard run** is apart, in danger style.
- What was not selected stays in the run's snapshot until it expires, and the dialog says so.

Approval is refused, with the reason, when the change list is incomplete, the result changed since it was read
("Reload the changes"), or a check the folder marks as required failed.

**Office-local runs.** Code never leaves the computer that ran it. Orbit shows file names and counts; lines,
per-hunk selection and comments work only in a browser on that computer, which reads them from orbit-link. Elsewhere
the tab says "Read the changes on <computer>". Approve-all and Discard stay available; partial approval does not.

## 8. Timeline view

After the reference the owner gave (a project timeline with rows, bars and milestones), built with Orbit's parts.

```
                   09:00        10:00        11:00  │now
Form checks     ◉  ▓▓▓▓▓▓▓▓░░◆─────◆                │
Fix sync        ◉                ▮◆                 │
```

- One row per task; the bar runs from the first run's start to the last run's end (or now). Gaps between runs are
  thin lines. The fill is plan progress of the active (else latest) run. Nobody types a percentage.
- Chip: the harness of the run, in its agent colour and with its name.
- Diamonds: run finished, entered review, approved, merged. Shapes differ for failed.
- Zoom: Hours, Days, Weeks, and Fit. A bar is never narrower than 6 px, and a short run shows its duration
  beside it, so a 38 s run is visible at any zoom.
- Selecting a row opens a detail panel: range, duration, completion, status, runs, "Open task".
- Keys: `↑`/`↓` rows, `←`/`→` milestones, `+`/`−` zoom, `T` now, `Enter` open.
- Loads the visible range only, 50 tasks at a time.
- Phones: a list grouped by day with the same facts.
- Screen readers: a table of the same rows.

## 9. States

| State | Board and Task |
| --- | --- |
| Loading | Skeleton shaped like the content. Never the previous task's rows. |
| Empty | Why, and one action ("No runs yet" → Start). "No match" is different, with "Clear filters". |
| Error | Plain words and Retry. |
| Stale | "Last update 3 min ago" with source; data stays, marked old. |
| Computer away | "Waits for <computer>". Controls that need it say why they are off. |
| Queued | Position in the queue. |
| Stuck | Amber "Stuck for 6 min", Stop and Open log. |
| Waiting | What it waits for, with the action. |
| Incomplete changes | "The change list is incomplete", Retry; Approve is off. |
| Expired workspace | "Workspace removed on <date>. Diff and history are kept." |

## 10. Keyboard

| Where | Keys |
| --- | --- |
| Everywhere in Kanban | `/` search, `C` new task, `?` key list |
| Board | `J`/`K` cards, `Enter` open, `M` move |
| Task | `1`–`6` tabs, `[`/`]` previous and next run |
| Changes | `J`/`K` files, `N`/`P` hunks, `Space` select, `V` viewed, `U` split/unified, `M` comment, `R` request changes, `A` approve |

Keys do nothing while typing or in a dialog. `A` only opens the dialog; approving still needs the passkey.
No animation on keyboard actions.

## 11. Fit with Orbit

- Parts from `web/src/ui/` (button, checkbox, picker, sheet, tooltip, scroll, kit). No native controls.
- Harness colour from `--agent-*`, always with the name. Green, amber and red only for status.
- Diff colours use `--ok`/`--dng` with `+`/`−` signs, so colour is never alone.
- Strings in `kanban.en.ts` and `kanban.id.ts`; English default. The API returns codes.
- Routes are lazy. The diff viewer and highlighter are their own chunk; initial JS stays under 200 KB gzip.
- Touch targets 40 px on coarse pointers; contrast AA in both themes.
- Implementation PRs use `emil-design-eng` and `ui-ux-pro-max`, with screenshots at 1440 and 390.
