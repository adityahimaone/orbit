// The badge rule, shared with the worker.
/** These codes stand for several things; their `count` is the number to show. */
const COUNTED = new Set(['alerts', 'mail_urgent', 'mail_urgent_work', 'mcp_approval', 'mcp_review', 'context_waiting', 'vault_conflicts', 'vault_proposals'])
export const openCount = (items: { code: string; params: Record<string, unknown> }[]) => items.reduce((n, i) => n + (COUNTED.has(i.code) ? Number(i.params.count) || 1 : 1), 0)
