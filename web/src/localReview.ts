export type Here = { diff: string; log: string }

/** Asks orbit-link on this computer for the changes of a card. It goes past Orbit on purpose:
 *  the answer is office code. It only works in a browser on the computer that ran the card. */
export async function readHere(port: number, ticket: string): Promise<Here> {
  const res = await fetch(`http://127.0.0.1:${port}/review`, { headers: { authorization: `Bearer ${ticket}` }, cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(20_000) })
  if (!res.ok) throw new Error('review')
  return (await res.json()) as Here
}
