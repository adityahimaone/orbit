# Orbit design guidelines

Read this before any change that alters how Orbit looks, reads or behaves. Tokens live in `web/src/theme.css`,
components in `web/src/ui/`. Where the code does not match this file yet, new work follows this file.

## Skills

Use both on every design change and name them in the pull request:

- `emil-design-eng` (polish, press and hover states, motion)
- `ui-ux-pro-max` (accessibility, forms, feedback, navigation; search its `ux` domain for the component at hand)

If `~/.claude/skills` lacks them, run `scripts/install-design-skills.sh`.

## Scales

| Scale | Steps | Use |
| --- | --- | --- |
| Spacing | 4, 8, 12, 16, 24, 32 px (`--sp-1` to `--sp-6`) | All gaps and padding. No other values. |
| Radius | 8 (`--r-sm`), 12 (`--r-md`), 16 (`--r-lg`), full (`--r-full`) | Controls 8, wells and popovers 12, cards and dialogs 16, pills full. |
| Type | 12, 13, 14, 16, 24, 32 px (`--t-xs` to `--t-2xl`) | Body 14. Nothing under 12. |

Numbers use tabular figures. Code, ids and source names use `--mono`.

## Colour

Colour never carries meaning alone: pair it with a word, a shape or an icon.

| Meaning | Colour | Token |
| --- | --- | --- |
| Success, healthy | green | `--ok` |
| Warning | amber | `--wrn` |
| Danger, destructive | red | `--dng`, `--dngink` |
| Info, selected, primary action | blue | `--act`, `--actink` |
| Neutral, unknown, off | grey | `--ink2`, `--ink3` |

Contrast is WCAG AA in both themes: 4.5:1 for text, 3:1 for large text, icons, focus rings and control edges.

## Charts

The data decides the chart ([ADR 4](adr/0004-data-decides-the-chart.md)), the feature's group decides the colour
([ADR 5](adr/0005-one-colour-per-feature-group.md)), and a widget offers only sizes it can fill
([ADR 6](adr/0006-widgets-offer-only-sizes-they-fill.md)).

| Question | Chart |
| --- | --- |
| How did it change? | Trend area or columns |
| Which is largest, fullest or due first? | Ranked bars |
| How is the total divided? | Segmented bar; treemap when there are many parts with names |
| When does it happen? | Heatmap |
| How close is one value to its limit? | Dial |
| Which way did agent runs go? | Flow, large sizes only |

- Colours come from `--g`, `--g1` to `--g4` of the nearest `[data-group]`. Green, amber and red are for status only.
  One exception, asked for by the owner: a series per coding assistant takes that assistant's logo colour
  (`--agent-*`), always with its name in the legend or row.
- A dial carries its number inside the ring. What does not fit goes under it, never over the arc.
- Use the parts in `web/src/ui/plot.tsx`. They measure their space: names shorten in the middle, rows that do not fit
  become "+n more", dates thin out.
- One axis has one unit and one order of magnitude. Otherwise draw two charts.
- Never merge items with the same short name, never make up a score, and show an unknown value as "—". One reading is
  not a trend: say so instead of drawing a dot.

The Topology widget is a second exception, asked for by the owner: each box takes its own colour (`--topo-*`, without
green, amber and red) and a light runs along its lines. The name is in the tooltip and the panel under the map, status
is a shape, nothing moves to or from stale data, and reduced motion shows still lines.

## Badges and counts

A navigation badge counts open items the owner can act on, with the real number. Use a dot with a tooltip when
there is no honest number. No badge at zero. The sidebar, the phone menu and the bell follow the same rule.

## Component states

Every interactive component has hover (only under `(hover:hover) and (pointer:fine)`), `:focus-visible`, `:active`
(scale 0.97), disabled and loading states. Touch targets are at least 40 by 40 px on coarse pointers. No native
browser controls, tooltips or dialogs: use `web/src/ui/` (`lint.test.ts` enforces this). One icon set:
`web/src/ui/icons.tsx`. No emoji as icons.

## Layout

- One surface level: a card holds dividers and lists, never another card.
- Filter bars fit one row: search first, then chips or pickers, then clear. Extra filters fold behind one button.
- Destructive actions (Delete, Remove, Revoke) use the danger style, apart from neutral actions, and confirm.

## Dialogs

Widths: 420 px (confirm), 560 px (form), 720 px (wide form, two columns from 800 px up), 1040 px (the card
composer: writing on the left, settings on the right; full screen under 560 px). The body scrolls, never
the page. Long forms keep their actions in a sticky footer. Esc closes and focus returns to the trigger.

## Tables

Numbers align right. Status is a pill with a word. Large lists are paginated or virtualized. Text clamps by lines
with a way to read the rest; it never scrolls or cuts off sideways.

## Loading, empty, error and stale

- Loading: a skeleton shaped like the content, in the content area only. Never dim the whole page.
- Never show the previous view's rows under a new view's title.
- Empty: say why, and offer one action. "Nothing yet" and "nothing matches the filters" are different states.
- Error: plain language and a Retry. Raw exception text, stack traces and codes belong in the Log, not on a page.
- Every data widget shows its source, last sync and stale or offline state.
- Numbers: round for reading. A share above zero and below one is `<1%`, never `0%`. Show names, not ids.

## Motion

120 to 200 ms with `--out`, transform and opacity only, exits faster than entrances. No animation on actions made
from the keyboard many times a day. `prefers-reduced-motion` removes movement.
One exception, asked for by the owner: the notification cards of the desktop app grow out of the menu bar in 620 ms and draw an outline (docs/DESKTOP.md).

## Toasts

`toast.success`, `.info`, `.warning` and `.error` in `web/src/ui/toaster.tsx`. A toast confirms or reports; a state the
owner must act on belongs on the page. Errors stay until closed; success and info leave after 4 s, warnings after 6 s,
and a toast with an action after at least 8 s. Saying the same thing again restarts the toast and adds no copy.
Offer `action` (Undo) only where the way back really exists.

## Words

English is the default and Indonesian is in Settings. Every string goes in both `web/src/i18n/*.en.ts` and
`*.id.ts`. The API returns codes, never sentences.

## Pull request checklist

- [ ] Before and after screenshots, desktop (1440) and phone (390)
- [ ] Loading, empty and error states checked
- [ ] Keyboard order, visible focus, Esc and focus return
- [ ] Contrast in both themes, touch targets
- [ ] English and Indonesian strings
- [ ] No native controls
- [ ] `cd web && pnpm test && pnpm build`, `cd worker && pnpm check`
- [ ] Skills used are named
