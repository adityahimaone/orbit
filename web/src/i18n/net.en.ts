// Words for specs and the connection chart. They load with the Devices page, see netWords in index.ts.
export default {
  net: {
    title: 'Connection', note: 'Ping from your VPS to this device, not from this browser.', range: 'Range',
    ranges: { h1: '1 h', h6: '6 h', h48: '48 h', d90: '90 days' },
    now: 'Now', median: 'Median', p95: '95th percentile', loss: 'Lost', via: 'Path',
    path: { direct: 'Direct', derp: 'Relay (DERP)', peer: 'Peer relay' },
    live: 'Live, updates every 10 seconds', delayed: 'Updated every minute', quiet: 'No pings in this range. The agent on the VPS sends them; update orbit-agent if it is old.',
    noAnswer: 'No answer', chart: 'Ping to {{name}} over {{range}}',
    power: {
      title: 'Power', note: 'Through the smart plug, by your VPS.', on: 'Power on', shutdown: 'Shut down', cut: 'Cut the outlet',
      plug: 'Plug', plugOn: 'On', plugOff: 'Off', draw: 'Drawing now', today: 'Today', days: 'Last {{days}} days', started: 'Started', busy: 'Working. This can take a few minutes.',
      done: 'Last action finished {{at}}', failed: 'Last action failed {{at}}',
      onText: 'Turn {{name}} on. The plug is switched off and on again if the computer does not answer.', shutdownText: 'Ask {{name}} to shut down. Unsaved work there is lost.',
      cutText: 'This cuts the power of {{name}} at once. A running computer can lose data.', type: 'Type {{name}} to confirm',
    },
    term: {
      heading: 'Terminal', note: 'Through ssh on your VPS. Asks for your passkey or PIN each time; only that a session happened is logged, never what was typed.',
      open: 'Open {{name}}', opening: 'Opening', title: 'Terminal: {{name}}', close: 'Close session', closeAll: 'Close all sessions', closedAll: 'All sessions closed', ended: 'Session ended', confirm: 'A shell can do anything that its ssh user can. Confirm it is you.', off: 'Not set up for this device', how: 'To open a shell on {{name}}, add it to link.json of Orbit Link on the computer that runs ssh (your VPS), then restart it. The ssh user there must reach it with a key.',
    },
    processor: 'Processor use', use: 'Now', uptime: 'Running for', gpuUse: 'Graphics use', gpuText: '{{util}}% · {{temp}} °C · {{used}} of {{total}}', battery: 'Battery', charging: '{{pct}}%, charging', onBattery: '{{pct}}%', measured: 'Measured by Orbit Link {{age}}',
    cpu: 'Processor', cores: '{{cores}} threads', memory: 'Memory', disk: 'Disk', gpu: 'Graphics', system: 'System', relay: 'Nearest relay', exit: 'Exit node', exitOffered: 'Offered', full: 'At this pace the disk is full in about {{days}} days', specs: 'Hardware',
  },
}
