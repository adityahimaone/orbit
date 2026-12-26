import { api, ApiError } from './api'
import type { Target } from './delegate'

/**
 * Starts a run for a card. A computer that is away gets it when it connects, and a session
 * that can not be gone on with there starts anew.
 */
export async function startCard(card: string, target: Target, resume: boolean): Promise<void> {
  const go = (again: boolean) => api(`/api/m/kanban/cards/${card}/run`, 'POST', { ...target, resume: again, wait: target.machine !== 'auto' })
  try {
    await go(resume)
  } catch (e) {
    if (!(resume && e instanceof ApiError && e.code === 'no_session')) throw e
    await go(false)
  }
}
