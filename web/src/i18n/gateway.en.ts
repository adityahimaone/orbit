export default {
  gateway: {
    lead: 'Your own AI model gateway: what it used, what it spent and what is resting.',
    note: 'From what orbit-gateway sends every 15 minutes. Cost is worked out from the prices in its config, not from your bill.',
    empty: 'The gateway has not reported yet. Make a token with the scope "gateway" and add the orbit part to its config: see deploy/README.md in orbit-gateway.',
    range: 'Time range', week: '7 days', month: '30 days',
    traffic: 'Traffic', requests: 'Requests', tokens: 'Tokens', cost: 'Cost', errors: 'Errors', unpriced_one: '{{count}} request used a model with no price and is not in the cost.', unpriced_other: '{{count}} requests used models with no price and are not in the cost.',
    daily: 'Cost per day', dailyRequests: 'Requests per day', noTraffic: 'No requests in this range.',
    by: 'Group by', provider: 'Provider', model: 'Model', agentKey: 'Agent key',
    keys: 'Agent keys', keysNote: 'Spent today against the daily budget. Budgets are set in the gateway config.', spent: '{{spent}} of {{budget}} today', spentFree: '{{spent}} today, no budget', off: 'Switched off', over: 'Budget reached',
    providers: 'Providers', keyCount_one: '{{count}} key', keyCount_other: '{{count}} keys', mayTrain: 'May train on your prompts', ready: 'Ready', resting: 'Resting',
    combos: 'Combos', noCombos: 'No combos in the config.',
    restingTitle: 'Resting now', until: 'until {{time}}', stale: 'This is the last report, not what is happening now.',
    reason: { key_rejected: 'Key rejected', out_of_credit: 'Out of credit', model_not_found: 'Model not found', rate_limited: 'Rate limited', provider_error: 'Provider error' },
    strategy: { fallback: 'In order', round_robin: 'Take turns', sticky: 'Stay on one', cheapest: 'Cheapest first', fastest: 'Fastest first' },
  },
}
