// Words for specs and the connection chart. They load with the Devices page, see netWords in index.ts.
export default {
  net: {
    title: 'Connection', note: 'Ping from your VPS to this device, not from this browser.', range: 'Range',
    ranges: { h1: '1 h', h6: '6 h', h48: '48 h', d90: '90 days' },
    now: 'Now', median: 'Median', p95: '95th percentile', loss: 'Lost', via: 'Path',
    path: { direct: 'Direct', derp: 'Relay (DERP)', peer: 'Peer relay' },
    live: 'Live, updates every 10 seconds', delayed: 'Updated every minute', quiet: 'No pings in this range. The agent on the VPS sends them; update orbit-agent if it is old.',
    noAnswer: 'No answer', chart: 'Ping to {{name}} over {{range}}',
    cpu: 'Processor', cores: '{{cores}} threads', memory: 'Memory', disk: 'Disk', gpu: 'Graphics', system: 'System', relay: 'Nearest relay', specs: 'Hardware',
  },
}
