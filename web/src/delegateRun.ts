import { api, ApiError } from './api'
import { t } from './i18n'
import type { Target } from './delegate'

/**
 * Starts a run for a card. A computer that is away gets it when it connects, and a session
 * that can not be gone on with there starts anew.
 */
export async function startCard(card: string, target: Target, resume: boolean): Promise<{ waiting: boolean }> {
  const go = (again: boolean) => api<{ waiting: boolean }>(`/api/m/kanban/cards/${card}/run`, 'POST', { ...target, resume: again, wait: target.machine !== 'auto' })
  try {
    return await go(resume)
  } catch (e) {
    if (!(resume && e instanceof ApiError && e.code === 'no_session')) throw e
    return await go(false)
  }
}

/** What to say after a start: a computer that is away has not started anything yet. */
export const said = (r: { waiting: boolean }) => t(r.waiting ? 'kanban.run.held' : 'kanban.run.started')
