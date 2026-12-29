export default {
  office: {
    lead: 'Companies you work for. Read only: Orbit never changes anything in their tools.',
    add: 'Add company', addTitle: 'Add a company', editTitle: 'Edit company', note: 'Note', noteHint: 'For example your role. Optional.',
    empty: 'No company yet. Add one, then plug in its work tools.', noPlugins: 'Nothing plugged in yet.',
    open: 'Open', back: 'All companies',
    removeTitle: 'Delete {{name}}?', removeText: 'This also deletes every item its tools sent. It can not be undone.', removed: 'Company deleted',
    plug: 'Add {{name}}', plugTitle: '{{name}} plugin', link: 'Web address', linkHint: 'Where the Open button goes. Kept in your database, never in the code.',
    unplugTitle: 'Remove {{name}}?', unplugText: 'This deletes the items it sent.', unplugged: 'Plugin removed', remove: 'Remove', setup: 'Connector setup',
    waiting: 'Waiting for the connector', live: 'Sent {{age}}', stale: 'Old data, sent {{age}}',
    error: { auth_failed: 'The last try was refused. Check the token or password on the office computer.', unreachable: 'The last try could not reach the server. Is that computer on the office network?', bad_answer: 'The last try got an answer the connector does not understand.' },
    section: { story: 'Stories', task: 'Tasks', issue: 'Issues', review: 'To review', mr: 'My merge requests', todo: 'To-dos', event: 'Recent activity' },
    none: 'Nothing open.', noTitle: 'Title not sent', due: 'due {{date}}', more_one: '{{count}} more', more_other: '{{count}} more', less: 'Show less',
    setupTitle: 'Connect {{name}}', setupLead: 'Run this on a computer that reaches the office network. Its passwords and tokens stay on that computer.',
    setupPolicy: 'Check that your employer allows a copy of this data outside the office before you run it. Titles are not sent unless you turn them on.',
    setupToken: '1. Make a token that can only write work items:', setupEnv: '2. Put this in a file that only you can read (chmod 600):', setupRun: '3. Look at what would be sent, then run it:',
    copy: 'Copy', copied: 'Copied',
  },
}
