/** Where the page of a module is. Messages of the Worker link there too. */
export const modulePath: Record<string, string> = { apps: '/apps', devices: '/devices', cloudflare: '/cloudflare', usage: '/usage', jev: '/jev', gateway: '/gateway', mail: '/mail', databases: '/databases', github: '/github', renewal: '/renewal', costs: '/costs', vault: '/passwords', tools: '/tools', t3: '/t3code', browser: '/browser', kanban: '/kanban', context: '/context', today: '/today', security: '/security', office: '/office', proof: '/proof' }

/** Where to go for one item: the page of its module, unless the way out is elsewhere. */
export const itemPath = (i: { code: string; module: string }) => (i.code === 'agents_paused' ? '/settings/security/emergency' : i.code.startsWith('vault_conflicts') || i.code === 'vault_proposals' || i.code.startsWith('vault_stale') ? '/context/sync' : modulePath[i.module] ?? '/')
