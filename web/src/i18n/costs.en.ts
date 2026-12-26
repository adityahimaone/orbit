export default {
  costs: {
    lead: 'What you pay, and how much AI you use.',
    next: 'Due next month ({{month}})', average: 'Average per month', averageNote: 'Yearly charges divided by 12.', none: 'Nothing to add up',
    subscriptions: 'Subscriptions', subscriptionsNote: 'From the amounts in Renewal. Currencies are not converted.', empty: 'Add an entry with an amount such as USD 20 or Rp 150.000 in Renewal.', open: 'Open Renewal',
    unread_one: '{{count}} entry has no readable amount and is not in the totals.', unread_other: '{{count}} entries have no readable amount and are not in the totals.',
    noAmount: 'no readable amount', perMonth: '{{value}} a month', once: 'one-off',
    ai: 'AI usage', aiNote: 'Last 30 days, from 9Router on your VPS.', aiEmpty: '9Router is not connected yet. Set it up in the VPS agent: see docs/DEPLOY.md.',
    tokens: 'Tokens', requests: 'Requests', estimate: 'Estimate at API prices', estimateNote: 'What this traffic would cost at list prices. It is not your bill.',
    assistants: 'Coding assistants', assistantsNote: 'Last 90 days, counted by Orbit Link on your computers.',
    assistantsEmpty: 'No computer has reported yet. On your Mac run "orbit-link usage on": see docs/DEPLOY.md.',
    assistantsEstimate: 'At API list prices, not your bill. 9Router can see the same traffic, so do not add the two.',
    assistant: 'Assistant', sessions: 'Sessions', share: 'Share', others: 'Others', noAssistantUse: 'No usage in the last 90 days.',
    unpriced: '{{tokens}} tokens have no known price and are not in the estimate.', balance: '{{name}} balance: {{value}}',
    dailyCost: 'Estimated cost per day', breakdown: 'Tokens and cost', cached: 'Cached input', uncached: 'Uncached input', savings: 'Saved by cache', byType: 'Cost by type', cacheRead: 'Cache read', cacheWrite: 'Cache write',
    problem: {
      t3_missing: 'T3 Code was not found, so the assistants it counts are missing.', t3_not_running: 'T3 Code is not running.', t3_failed: 'T3 Code could not report usage.',
      unreadable: 'Some {{tool}} history could not be read.', access_needed: 'Turn on "Show in Usage" for {{tool}} in T3 Code.', balance_failed: 'The {{tool}} balance could not be read.', too_many: 'Too much history: the oldest days are left out.',
    },
    daily: 'Tokens per day', models: 'Models', model: 'Model', provider: 'Provider', input: 'Input', output: 'Output', noTraffic: 'No requests in the last 30 days.',
  },
}
