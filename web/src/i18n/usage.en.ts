// Words of the Usage page. They load with it, see usageWords in index.ts.
export default {
  usage: {
    lead: 'How much of the free limits your Cloudflare account uses. Daily limits reset at 00:00 UTC.',
    setup: 'No analytics token yet. Make a Cloudflare API token with Account Analytics: Read, then run "wrangler secret put ORBIT_CF_ANALYTICS_TOKEN" and set ORBIT_CF_ACCOUNT_ID. See docs/DEPLOY.md, Usage.',
    none: 'Nothing counted yet. The first numbers arrive within 15 minutes.',
    now: 'Now', of: '{{used}} of {{limit}}', per: { day: 'today', month: 'this month', total: 'stored' }, unknown: 'Not measured',
    forecast: 'At this pace: {{value}} by the reset',
    metric: {
      'd1.rowsWritten': 'D1 rows written', 'd1.rowsRead': 'D1 rows read', 'd1.bytes': 'D1 storage', 'workers.requests': 'Workers requests', 'workers.errors': 'Workers errors', 'workers.subrequests': 'Workers subrequests',
      'do.requests': 'Durable Object requests', 'do.rowsWritten': 'Durable Object rows written', 'do.rowsRead': 'Durable Object rows read', 'do.bytes': 'Durable Object storage',
      'r2.classA': 'R2 class A operations', 'r2.classB': 'R2 class B operations', 'r2.bytes': 'R2 storage', 'github.actionsMinutes': 'GitHub Actions minutes',
    },
    history: 'History', what: 'Metric', span: 'Span', d31: '31 days', d365: '1 year', chart: '{{name}} per day', split: 'By source, latest day', name: 'Source', value: 'Amount',
    writes: 'Statements that wrote the most, last 24 hours', reads: 'Statements that read the most, last 24 hours', statement: 'Statement', runs: 'Runs', rowsRead: 'Rows read', rowsWritten: 'Rows written', efficiency: 'Returned per read',
    database: 'Database', part: { d1: 'D1 operations', d1_size: 'D1 storage', d1_queries: 'D1 statements', workers: 'Workers', do: 'Durable Objects', do_rows: 'Durable Object rows', do_size: 'Durable Object storage', r2: 'R2 operations', r2_size: 'R2 storage' },
    partial: 'Some numbers could not be read', error: '{{part}}: {{error}}',
    vizProjection: 'Projected 7-day trend',
  },
} as const
