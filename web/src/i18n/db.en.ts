export default {
  db: {
    lead: 'Health and use of every database. Numbers only: Orbit never reads rows and has no SQL console.',
    none: 'No database yet.', provider: { cloudflare: 'Cloudflare', turso: 'Turso', custom: 'Custom' }, kind: { d1: 'D1', r2: 'R2 bucket', do: 'Durable Object', libsql: 'libSQL' },
    name: 'Database', usedBy: 'Used by', size: 'Size', reads: 'Reads today', writes: 'Writes today', requests: 'Requests', trend: '14 days', health: 'Health', last: 'Last data',
    healthy: 'Healthy', noData: 'No numbers yet', unused: 'Unused?', hidden: 'Hidden', showHidden: 'Show hidden',
    filter: 'Provider', all: 'All', sort: 'Sort by', sortName: 'Name', sortReads: 'Reads', sortWrites: 'Writes', sortSize: 'Size',
    totals: '{{provider}}: {{count}} databases, {{size}}', allowances: 'Plan allowances',
    metric: { 'd1.rowsRead': 'D1 rows read', 'd1.rowsWritten': 'D1 rows written', 'd1.bytes': 'D1 storage', 'r2.classA': 'R2 class A', 'r2.classB': 'R2 class B', 'r2.bytes': 'R2 storage', 'do.requests': 'DO requests', 'do.rowsRead': 'DO rows read', 'do.rowsWritten': 'DO rows written', 'do.bytes': 'DO storage', rowsRead: 'Turso rows read', rowsWritten: 'Turso rows written', bytes: 'Turso storage' },
    per: { day: 'today', month: 'this month', total: 'now' },
    problem: {
      db_blocked_reads: 'Turso blocks reads', db_blocked_writes: 'Turso blocks writes', db_error: 'Check failed: {{error}}', db_spike_reads: 'Reads {{times}}× the usual', db_spike_writes: 'Writes {{times}}× the usual',
      db_unprotected: 'Delete protection is off', db_unused: 'No reads or writes for 30 days', db_full_soon: 'Full in about {{days}} days at this rate',
    },
    setup: { turso: 'For Turso, set the Worker secrets ORBIT_TURSO_TOKEN (scope read) and ORBIT_TURSO_ORG.', cloudflare: 'For Cloudflare, set ORBIT_CF_ANALYTICS_TOKEN and ORBIT_CF_ACCOUNT_ID.' },
    add: {
      title: 'Add databases', d1: 'Name your D1 databases', d1Note: 'Paste what npx wrangler d1 list prints. Only ids and names are read.', paste: 'wrangler d1 list output', save: 'Save names', named: 'Named', 
      custom: 'Custom libSQL server', customNote: 'A passkey is asked for. Orbit runs only these statements, every 15 minutes:', tokenNote: 'Use a read-only token if the server has them: a full token could read rows, although Orbit never asks for any.',
      name: 'Name', url: 'Address (libsql:// or https://)', token: 'Database token', test: 'Test and add', vault: 'Set the Worker secret ORBIT_VAULT_KEY first. Tokens are only stored encrypted.',
    },
    one: {
      back: 'All databases', range: 'Range', d7: '7 days', d30: '30 days', d365: '1 year', traffic: 'Traffic', limit: 'Free limit {{n}} a day, for the whole account.', storage: 'Storage', statements: 'Heaviest statements, last 24 h',
      noStatements: 'The provider reports no statements for this database.', statementsFailed: 'The provider did not give statements.', read: 'Rows read', written: 'Rows written', returned: 'Read per returned', index: 'Likely missing index',
      events: 'Events', noEvents: 'No outage or cut-off recorded.', rename: 'Name', apps: 'Used by', noApps: 'Add apps under Apps first.', saveName: 'Save', hide: 'Hide', unhide: 'Show again', remove: 'Remove', removeTitle: 'Remove {{name}}?', removeText: 'The stored token and history go. The database itself is not touched.',
      backup: 'No backup information.', region: 'Region {{region}}', group: 'Group {{group}}', latency: 'Answered in {{n}} ms', objects: '{{tables}} tables, {{indexes}} indexes',
    },
  },
}
