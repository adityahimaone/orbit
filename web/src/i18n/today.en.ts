// Words for the Today page. The Worker also reads `message` for the morning message.
export default {
  today: {
    title: 'Today', next: 'Do this first', queue: 'Then', queueNote: '{{count}} open, in the order to take them',
    phase: { morning: 'Your plan for the day.', day: 'What is now and what comes next.', evening: 'What got done, and what moves on.' },
    clear: 'Nothing is waiting for you.', clearNote: 'Cards, urgent mail, approvals and problems show up here as they arrive.', openBoards: 'Open the boards',
    accept: 'Accept plan', accepted: 'Plan accepted. New things go to the end.', unaccept: 'Re-plan', unaccepted: 'Planning again from the current order.',
    fresh: 'New', pinnedTag: 'First', why: 'Why here', all: 'Show all {{count}}', fewer: 'Show fewer',
    reason: {
      pinned: 'You put it first', broken: 'Something is broken', warning: 'Needs a look', overdue: 'Overdue', due_today: 'Due today', due_soon: 'Due soon', agent_waiting: 'An agent waits for you',
      review: 'Waits for your review', in_progress: 'You started it', priority: 'Has priority', urgent_mail: 'Urgent mail', important_mail: 'Important mail', pull_request: 'Open pull request',
      waiting_long: 'Waiting for days', lowered: 'Your rule: lower', raised: 'Your rule: higher', jev: 'Jev picked it',
    },
    kind: { attention: 'Alert', mail: 'Mail', card: 'Card', pr: 'Pull request', approval: 'Approval' },
    do: { open: 'Open', done: 'Done', tomorrow: 'Tomorrow', later: 'Later', pin: 'Put first', unpin: 'Unpin', card: 'Make a card', undo: 'Undo', more: 'More actions' },
    said: { done: 'Marked done.', tomorrow: 'Moved to tomorrow.', later: 'Back in three hours.', pin: 'Now first.', unpin: 'Unpinned.', card: 'Card created.', undo: 'Brought back.' },
    board: 'Board', pickBoard: 'Make a card on which board?', noBoard: 'Make a board first, then cards can be created from here.',
    keys: 'Keys: J and K move, Enter opens, D done, S tomorrow, L later, P first, C card.', swipe: 'Swipe left for tomorrow, right to finish or put first.',
    plan: {
      title: 'Plan', fits: '{{need}} of work, {{free}} free', evening: 'The working day is over.', over: 'Does not fit today', overNote: 'Move these, or make room.',
      empty: 'No free time left today.', meeting: 'Meeting', part: 'part', allDay: 'All day',
    },
    cal: {
      focus: 'Focus', calendar: 'Calendar', view: 'Calendar view', day: 'Day', week: 'Week', month: 'Month', card: 'Card due', renewal: 'Renews',
      prev: { day: 'Day before', week: 'Week before', month: 'Month before' }, next: { day: 'Next day', week: 'Next week', month: 'Next month' },
      join: 'Join', google: 'Open in Google Calendar', close: 'Close', free: 'Marked as free, so the plan does not count it.', nothing: 'Nothing planned', emptyDay: 'Nothing planned on this day.', unread: 'Meetings not read',
      entries_one: '{{count}} entry', entries_other: '{{count}} entries', more: '+{{count}} more',
    },
    calendar: {
      none: 'No calendar is connected, so the plan assumes no meetings.', connect: 'Connect a calendar', pick: 'Calendar', use: 'Use it', add: 'Add Google Calendar in MCP hub',
      stale: 'The calendar could not be refreshed. Meetings may be missing.', error: 'The calendar could not be read. Meetings are not in this plan.',
      approve: 'Approve the list_events tool in MCP hub, under Tools, so Orbit can read it.', tools: 'Open the tools', sync: 'Refresh calendar', synced: 'Calendar refreshed.',
      from: '{{name}}, read {{age}}', off: 'Disconnect', offDone: 'Calendar disconnected.',
    },
    problem: { mail: 'Mail has not synced lately, so urgent mail may be missing.', github: 'GitHub has not synced lately, so pull requests may be missing.' },
    since: { title: 'Since you last looked', note: 'Changes since {{time}}', none: 'Nothing changed.', opened: 'Started', resolved: 'Resolved', recovered: 'Recovered after {{count}} min' },
    done: { title: 'Done today', carry: '{{count}} carry over to tomorrow.' },
    rules: {
      title: 'What Orbit learned', note: 'Nothing changes until you say yes.', active: 'Your rules',
      lower: 'You have put off {{what}} on {{count}} days. Rank it lower from now on?', raise: 'You have put {{what}} first on {{count}} days. Rank it higher from now on?',
      yes: 'Yes', hide: 'Hide it', no: 'No', saved: 'Rule saved.', dismissed: 'Orbit will not ask again.', remove: 'Remove', removed: 'Rule removed.',
      effect: { hide: 'Hidden', lower: 'Ranked lower', raise: 'Ranked higher' },
    },
    jev: { ask: 'Ask Jev', note: 'The first two are close. Jev can give a second opinion.', sure: 'Jev put it first, {{pct}} sure.', unsure: 'Jev was only {{pct}} sure, so the rules decide.', asked: 'Jev answered.' },
    message: { problems: '{{n}} things need attention', test: 'Notifications work on this device.', meeting: 'Meeting', starts: 'Starts at {{time}}, in {{n}} min', old: 'Calendar last read at {{time}}', title: 'Today', clear: 'Nothing is waiting for you.', meetings: 'Meetings today: {{n}}', calendar: 'The calendar could not be read.', more: '{{n}} more in Orbit.', over: '{{n}} do not fit today.', mail: 'An urgent or important email', approval: 'An agent waits for approval' },
  },
}
