// Words of the Browser page. They load with it, see browserWords in index.ts.
export default {
  browser: {
    lead: 'A browser your agents drive. It runs on your own computer, and you can watch or take over at any time.',
    hubOff: 'The MCP hub is switched off, and the browser is reached through it. Switch it on in Settings, Modules.',
    setupTitle: 'Connect a browser', setupLead: 'Run orbit-browser on a computer with Docker, then share it through Orbit Link. The steps are in the README of the orbit-browser repository.',
    openHub: 'Open Computers',
    off: 'This server is switched off in the MCP hub.', read: 'Read {{age}}', neverRead: 'Not read yet', old: 'Last read {{age}}. {{reason}}',
    stopAll: 'Stop all', stoppedAll: 'All browsers stopped.',
    running: 'Running', noneRunning: 'No browser is running.', startedAt: 'started {{age}}',
    working: 'With the agent', waiting: 'Waits for you: {{reason}}',
    watch: 'Watch', watchTitle: 'Live view', watchLead: 'It opens in a new tab. You can click and type there.', openLive: 'Open live view', ready: 'The live view is ready.',
    resume: 'Hand back', resumeTitle: 'Hand back to the agent', note: 'Message for the agent (optional)', resumed: 'Handed back.',
    stop: 'Stop', stopped: 'Browser stopped. Its logins are kept.',
    profiles: 'Profiles', noProfiles: 'No profile yet. A profile keeps its own logins and says where an agent may go.', add: 'New profile', edit: 'Edit', remove: 'Delete', open: 'Start', opened: 'Browser started.',
    removeTitle: 'Delete {{name}}?', removeText: 'Its cookies and logins are deleted from that computer. This can not be undone.', removed: 'Profile deleted.', saved: 'Profile saved.',
    name: 'Name', id: 'Id', idHint: 'Lower case letters, digits and dashes', level: 'What the agent may do', route: 'Leaves through',
    levelName: { sandbox: 'Sandbox', 'signed-in': 'Signed in', watch: 'Watch only' },
    levelNote: { sandbox: 'Every site and every tool, with no accounts.', 'signed-in': 'Only the sites below. It can click and type, not run scripts.', watch: 'It can open and read pages, nothing else.' },
    routeDirect: 'The computer itself',
    domains: 'Sites', domainsHint: 'example.com, then Enter',
    accounts: 'Accounts from Bitwarden', accountsOff: 'Bitwarden is not set up on that computer.', addAccount: 'Add account', removeAccount: 'Remove account', accountId: 'Id', accountLabel: 'Label', accountItem: 'Bitwarden item id',
    activity: 'Activity', noActivity: 'Nothing yet.', ok: 'Done', failed: 'Failed',
  },
  errors: {
    browser_hub_off: 'The MCP hub is switched off.', browser_not_shared: 'This is blocked in the MCP hub, or the computer does not share it.', browser_sign_in: 'The browser did not accept the token. Check ORBIT_BROWSER_TOKEN on that computer.',
    browser_refused: 'The browser refused this.', browser_full: 'All browser sessions are in use. Stop one first.', browser_route: 'That computer has no such route.', browser_gone: 'This browser is not running any more.', browser_domains: 'Sites are plain host names such as example.com, and a signed-in profile needs one.', browser_unclear: 'The browser gave an answer that Orbit does not understand.',
  },
}
