export default {
  jev: {
    lead: 'What Orbit asked Jev, what it cost, and how sure the answers were. Counted by Orbit; the TypeSafe console is the bill.',
    setup: 'Jev is not set up. Make a key at console.typesafe.ai/keys and store it as the Worker secret ORBIT_JEV_KEY (npx wrangler secret put ORBIT_JEV_KEY).',
    console: 'TypeSafe console',
    today: 'Today (WIB)', month: 'Last 30 days', calls: 'Calls', tokens: 'Input tokens', cost: 'Cost', p95: 'p95, last 24 h', low: 'Unsure answers', errors: 'Failed calls',
    ofCap: 'of {{cap}} allowed', estimate: 'at list price', share_one: '{{count}} call', share_other: '{{count}} calls', ms: '{{n}} ms',
    history: 'Calls a day', chart: 'Calls a day over the last 30 days', byFeature: 'By feature, 30 days', model: 'Model {{model}}', modelNote: 'A fixed version, so answers do not change under you.',
    feature: { playground: 'Playground', mcp: 'Agents (MCP)', mail: 'Mail', today: 'Today', security: 'Security' },
    log: { title: 'Calls', feature: 'Feature', outcome: 'Result', all: 'All', ok: 'Answered', failed: 'Failed', unsure: 'Only unsure', when: 'When', caller: 'Who', tokens: 'Tokens', time: 'Time', confidence: 'Lowest confidence', result: 'Result', more: 'Show more', details: 'Show answers', noAnswers: 'No answers: the call failed.', empty: 'No call matches these filters.', clear: 'Clear filters', never: 'No calls yet.', try: 'Open the playground' },
    play: {
      title: 'Ask Jev', lead: 'Type a text and a question. Nothing you type here is saved.', state: 'Text to judge', statePlaceholder: 'Paste a message, a log line, a ticket…',
      type: 'Kind of answer', choice: 'Choose one', rate: 'Rate on levels', noul: 'Yes or no', instructions: 'Question', instructionsPlaceholder: 'Which team should handle this?',
      options: 'Options, one per line as name: when it applies', levels: 'Levels, one per line, lowest first', ask: 'Ask', asking: 'Asking…', answer: 'Answer',
      yes: 'Yes', probability: 'Probability of yes', confidence: 'Confidence {{pct}}%', score: 'Score {{score}} of {{max}}', unsure: 'Below your {{pct}}% line: check it yourself.', used: '{{tokens}} input tokens',
      badOptions: 'Write at least two lines.',
    },
    viz: {
      historyAria: 'Daily Jev calls, unsure answers and failed calls over the last 30 days',
      tokensAria: 'Input token share by feature over the last 30 days',
      probAria: 'Option probabilities for {{name}}',
    },
  },
}
