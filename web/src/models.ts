// Models a harness takes but does not list itself. Claude Code has no command for it, so its
// versions are kept here. From Anthropic's model list of 2026-12-10; another id can still be typed.
export type Model = { id: string; label: string }

const version = (family: string, all: string[]) => all.map((v): Model => ({ id: `claude-${family.toLowerCase()}-${v.replace('.', '-')}`, label: `${family} ${v}` }))

/** The short names always mean the newest model of a family. */
export const CLAUDE_NEWEST: Model[] = ['Opus', 'Sonnet', 'Haiku', 'Fable'].map((f) => ({ id: f.toLowerCase(), label: f }))
export const CLAUDE_VERSIONS: Model[] = [
  ...version('Opus', ['5.6', '5.5', '5', '4.8', '4.7', '4.6']),
  ...version('Sonnet', ['5.6', '5.5', '5', '4.6']),
  ...version('Haiku', ['5.5', '4.5']),
  ...version('Fable', ['5.2', '5.1', '5']),
]

/** What the computer listed, with the versions of Claude next to it. */
export function modelsOf(harness: string, listed: Model[]): Model[] {
  if (harness !== 'claude') return listed
  const known = [...CLAUDE_NEWEST, ...CLAUDE_VERSIONS]
  return [...known, ...listed.filter((m) => !known.some((k) => k.id === m.id))]
}

const capital = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

/** The heading a model stands under in a long list: who makes it, or its family. "" is the newest of Claude. */
export function familyOf(harness: string, m: Model): string {
  if (harness === 'claude' && CLAUDE_NEWEST.some((x) => x.id === m.id)) return ''
  const maker = m.id.includes('/') ? m.id.split('/')[0] : (/^claude-([a-z]+)-/.exec(m.id)?.[1] ?? /^[A-Za-z]+/.exec(m.label || m.id)?.[0] ?? m.id)
  return capital(maker)
}

/** The name to show for an id: its label where one is known. */
export const modelName = (harness: string, id: string, listed: Model[] = []) => modelsOf(harness, listed).find((m) => m.id === id)?.label || id
