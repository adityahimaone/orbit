# Orbit

The owner's private control plane: one hub that reads devices, services, accounts and data stores, and says what needs attention.

## Language

### Core

**Module**:
One feature of Orbit with its own page, data sources, settings and kill switch.
_Avoid_: App (an **App** is something Orbit watches), plugin

**App**:
A website or service of the owner that Orbit watches.
_Avoid_: Module, project

**Source**:
One named stream of data that a **Module** refreshes on its own schedule and that shows its own age.
_Avoid_: Sync job, feed

**Upstream**:
An outside service that one or more **Sources** call with one credential.
_Avoid_: Provider (kept for databases), integration

**Cut-off**:
The state of an **Upstream** that Orbit has stopped calling, by itself after failures or by the owner's hand.
_Avoid_: Disabled (that is a switched-off **Module**), circuit breaker (implementation term)

### Telling the owner

**Attention Item**:
A problem that is true now and leaves the list when it stops being true.
_Avoid_: Issue, finding

**Notice**:
A record that something happened, which the owner reads or dismisses.
_Avoid_: Notification message, alert

**Alert**:
A message sent outside Orbit, today to Telegram.
_Avoid_: Notice

### Jev

**Jev Call**:
One request from Orbit to Jev, with its caller, cost and answers.
_Avoid_: Prompt, inference

**Confidence**:
Jev's own calibrated number for one answer, from 0 to 1.
_Avoid_: Score (a Jev question type)

### Email

**Mail Account**:
One mailbox that Orbit reads, marked **Personal** or **Work**.
_Avoid_: Connection (the hub's word for any server)

**Work Account**:
A **Mail Account** of the employer: less is stored and Jev never sees it.

**Category**:
What a mail is about.
_Avoid_: Label (Gmail's word), tag

**Level**:
How much a mail matters: Urgent, Important, Normal or Low.
_Avoid_: Priority, severity (used by **Attention Items**)

**Classification**:
The **Category** and **Level** of one mail, with the reason for them.
_Avoid_: Verdict (that is the tool rule result in the MCP hub)

**Needs Review**:
A **Classification** that neither a rule nor Jev could decide with enough **Confidence**.

### Databases

**Provider**:
A service that hosts databases: Cloudflare, Turso, or a custom server.

**Database**:
One data store at a **Provider** that Orbit reports on, such as a D1 database, an R2 bucket or a Turso database.
_Avoid_: Sub-database

**Backup**:
A copy of one D1 database in a Turso database of its own, made on a schedule or by hand. It is kept until the owner deletes it.
_Avoid_: snapshot, export

**Restore Ready**:
The newest Backup of a database answers, and its row counts are the ones it was made with. It does not mean a restore was tried.
