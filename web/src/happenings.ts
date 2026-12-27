// What happened to one app, in one list: outages, restarts and deploys. An outage that began
// soon after one of the others says so, which is often the whole explanation.
export type Happening = { at: number; kind: 'incident' | 'restart' | 'deploy'; after?: { kind: 'restart' | 'deploy'; seconds: number } }

/** Further apart than this and the two are not connected. */
export const SOON = 1800

export function happenings(incidents: number[], restarts: number[], deploys: number[], since: number): Happening[] {
  const causes = [...restarts.map((at) => ({ at, kind: 'restart' as const })), ...deploys.map((at) => ({ at, kind: 'deploy' as const }))].sort((a, b) => b.at - a.at)
  const all: Happening[] = [
    ...incidents.map((at): Happening => {
      const c = causes.find((x) => x.at <= at && at - x.at <= SOON)
      return { at, kind: 'incident', ...(c ? { after: { kind: c.kind, seconds: at - c.at } } : {}) }
    }),
    ...causes,
  ]
  return all.filter((h) => h.at >= since).sort((a, b) => b.at - a.at)
}
