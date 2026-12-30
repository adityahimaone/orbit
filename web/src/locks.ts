import { useLive } from './live'

/** Which actions ask for the passkey. The Worker decides; this only saves a needless dialog. */
export type Locks = { off: string[]; lockdown_at: number; locks: string[]; fixed: string[] }

export const asks = (d: Locks | null | undefined, id: string) => !d || !!d.lockdown_at || !d.off.includes(id)

/** True while the state is unknown, so it asks. */
export const useLocked = (id: string) => asks(useLive<Locks>('/api/locks').data, id)
