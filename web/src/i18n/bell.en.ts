export default {
  bell: {
    actions: 'Actions for {{title}}', viewAll: 'View all', category: 'Category', tab: { all: 'All', security: 'Security', system: 'System', email: 'Email', data: 'Data', agents: 'Agents' },
    markAll: 'Mark all read', allRead: 'All read', markRead: 'Mark read', settings: 'Bell settings', open: 'Open now', happened: 'Happened', fine: 'Nothing is wrong here.', quiet: 'Nothing new in the last 30 days.',
    openPage: 'Open', snooze: 'Snooze', mute: 'Mute this kind', muted: 'Muted', unmute: 'Unmute', times: '{{count}} times', new: 'new', resolved: 'Resolved: {{title}}',
    code: {
      passkey_added: 'A passkey was added: {{label}}', pin_removed: 'The PIN was removed after five wrong tries',
      upstream_cut: '{{name}} was cut off', upstream_restored: '{{name}} works again',
      mail_new_urgent_one: '1 new urgent mail', mail_new_urgent_other: '{{count}} new urgent mails',
      mail_new_urgent_work_one: '1 urgent work mail', mail_new_urgent_work_other: '{{count}} urgent work mails',
      run_done: 'Run ready for review: {{title}}', run_failed: 'Run failed: {{title}}', run_asks: 'Run has a question: {{title}}', run_allow: 'Run waits for your yes: {{title}}',
    },
    kind: { passkey_added: 'new passkeys', pin_removed: 'removed PINs', upstream_cut: 'cut off services', upstream_restored: 'services that work again', mail_new_urgent: 'new urgent mail', mail_new_urgent_work: 'new urgent work mail', run_done: 'finished runs', run_failed: 'failed runs', run_asks: 'runs that ask', run_allow: 'runs that wait for a yes' },
  },
}
