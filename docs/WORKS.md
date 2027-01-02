# Works: from a card to a merge

A card with mode **managed** is run by a coding harness on one of your computers (Orbit Link). Orbit sends words and
names, never commands.

## The card

| Choice | What it does |
| --- | --- |
| Computer, folder, harness, model, effort | Where and with what it runs. Agents may set these over MCP; starting still needs your passkey. |
| Run in Herdr | Claude Code works in a Herdr terminal, in the space of the folder (made when there is none). Watch, type, take over. |
| Start from | The branch the work starts from. |
| Branch for the result | An existing or new branch. `main`, the default branch of origin and a checked-out branch are never written. |
| If it cannot, use | A second harness, tried once: at a sign-in or install problem, or after the retries. |

## While it runs

- A permission dialog in Herdr is answered in Orbit or in the terminal, whoever is first. Other dialogs of the terminal
  say **Answer this one in Herdr**.
- A run in Herdr goes on when orbit-link restarts. Without a running core it works headless and says so.
- Stuck or wrong: stop it, change harness or model, and start again. The new run is told to look at what is there.
- A merge that conflicts or fails its checks: **Settle the conflict** on the finished card brings the target branch into its work, a harness settles it, and the card comes back for review.
- Work with conflict marks left in it is not joined and can not be approved.
- Files changed after a run ended, with or without Herdr, are never approved unseen: **Run checks again** first.

## Parts (orchestration)

**Split into parts** makes up to 8 cards. Write them yourself or let the harness propose them. One passkey starts all.

- Each part has its own worktree and, with Herdr, its own tab in one space.
- Parts that name the same file run one after the other. The others run side by side, up to `parallel` in `link.json`.
- A finished part is joined into the card's worktree. A conflict is redone once on top of the others, then waits for you.
- When all are joined the checks run once more and the card comes to Review: one change to read.

## Review

Approve all, some files or some hunks; send back with words; or throw away. Then merge (into the checked-out branch or a
named one), apply, push or open a pull request. `merge` and `push` are switched on per folder in `link.json`.

## MCP

`kanban_card_create` and `kanban_card_update` take `machine`, `workspace`, `harness`, `model`, `effort`, `engine`,
`base`, `branch` and `fallback`. `kanban_run_start` uses what the card says and always asks the owner.

## Needs

A new orbit-link on each computer (an older one gets none of the new choices) and migration `0070`.
