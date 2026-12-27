// The harnesses Orbit knows by name. Product names are the same in every language.
const NAMES: Record<string, [name: string, colour: string]> = {
  claude: ['Claude Code', 'claude'], agy: ['Antigravity', 'antigravity'], cmd: ['Command Code', 'commandcode'], dsh: ['DeepSeek Harness', 'dsh'], t3: ['T3 Code', 'other'],
}

export const harnessName = (id: string) => NAMES[id]?.[0] ?? id
/** The theme colour of a harness. It never stands alone: the name is next to it. */
export const harnessColour = (id: string) => `var(--agent-${NAMES[id]?.[1] ?? 'other'})`
