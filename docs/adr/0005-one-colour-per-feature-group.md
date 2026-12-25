# 5. One colour per feature group; status colours are reserved

Date: 2026-12-25. Status: accepted.

## Context

Chart green, amber and red were the same values as healthy, warning and danger, so ordinary data could look like
trouble. Blue and purple neighbours were hard to tell apart for colour-blind readers.

## Decision

Green, amber and red mean status only. Each widget takes the colour of its feature group for its icon and chart:

| Group | Dark | Light | Widgets |
| --- | --- | --- | --- |
| Infrastructure, blue | `#5B78FF` | `#2C4CFD` | Apps, Disk, Disk per device, Memory per device, Certificate, Deploys, Usage |
| Data and records, teal | `#12A5B8` | `#0891A5` | Databases, Logs, Activity, Vault |
| Agents and AI, violet | `#9B6BF2` | `#6D28D9` | Agent runs, T3, Harness, Tools, Jev |
| Work and personal, pink | `#E0559A` | `#B81F6E` | Kanban, GitHub, Mail, Renewals |

A chart with several parts uses shades of its group colour. Parts that are a status use the status colours, always
with a word or an icon. Critical & attention has no group: it is all status.

## Consequences

- The `--ch-1` to `--ch-6` tokens are replaced by group colours and their shades.
- Many shades of one hue are hard to tell apart, so parts carry direct labels and small ones fold into "Other".
