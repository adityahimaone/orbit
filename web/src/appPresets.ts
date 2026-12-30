// The apps that can be connected to a computer without a token. A preset is the smallest set of
// Orbit's own tools that the app needs; the owner can change it later like any connection.

export type AppPreset = { id: string; name: string; tools: readonly string[]; proof: string }

export const appPresets: readonly AppPreset[] = [
  { id: 'herdr', name: 'Herdr', tools: ['kanban_boards', 'kanban_cards', 'kanban_card'], proof: 'kanban_boards' },
  { id: 'terminal', name: 'Terminal', tools: ['kanban_boards', 'kanban_cards', 'kanban_card', 'overview', 'devices', 'apps', 'list_skills', 'read_skill'], proof: 'kanban_boards' },
]

export const presetOf = (id: string) => appPresets.find((p) => p.id === id)

/** The first version of orbit-link that can call the hub for an app. */
export const APP_LINK_VERSION = 7
