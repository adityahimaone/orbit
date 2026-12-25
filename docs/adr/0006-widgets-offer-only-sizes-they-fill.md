# 6. A widget offers only the sizes it can fill

Date: 2026-12-25. Status: accepted.

## Context

All widgets offered all 7 sizes. Many had too little data for the large ones, and code that tested for "width is 2"
drew the small version at 3 and 4 columns.

## Decision

A widget measures its real space and uses one of three layouts: small, wide or large. Every widget offers 1x1, 2x1
and 2x2. The rest depends on the data:

- 3x1 and 4x1: Disk, Logs, Activity, Vault, Databases, Jev, Agent runs, Critical & attention.
- 3x1 and 4x1 also: Disk per device, Memory per device.
- 1x2: Apps, GitHub, Mail, Certificate, Renewals, Disk per device, Memory per device.
- The device map needs height: only 1x2, 2x2, 4x2 and 4x3.
- 4x2: Agent runs, Logs, Critical & attention.

A label that does not fit is hidden and its value is shown on hover or tap. Extra items fold into "+N more".

## Consequences

- A saved size that is no longer offered moves to the nearest one that is. Order and hidden state are kept.
- The size menu differs between widgets.
- Each widget also keeps its own name, the text beside its number and which parts are hidden, in the browser. The source
  and its last sync cannot be hidden.
