import { act } from '../actions'
import { api, type Proof } from '../api'
import { t } from '../i18n'
import { reload } from '../live'
import { addTerm, type Host } from '../terms'

/** Asks for a ticket, with proof of who is at the screen unless that lock is off, and opens the shell in the panel. */
export async function connect(host: Host, proof?: Proof) {
  let ticket = ''
  if (await act(async () => { ticket = (await api<{ ticket: string }>(`/api/m/devices/terminal/${host.machine}/${host.id}`, 'POST', { proof })).ticket }, t('net.term.opening'))) addTerm(host, ticket)
  // The lock may have been switched on since this page last looked.
  else if (!proof) reload()
}
