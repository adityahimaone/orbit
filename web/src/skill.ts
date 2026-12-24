// The SKILL.md format: a name and a description between dashes, then the instructions.
// The Worker uses this file too.

export type Skill = { name: string; description: string; body: string }
export const SKILL_NAME = /^[a-z0-9][a-z0-9-]{0,63}$/
export const MAX_SKILL = 60_000

const plain = (v: string) => v.trim().replace(/^"([\s\S]*)"$|^'([\s\S]*)'$/, (_, d, s) => d?.replace(/\\(["\\])/g, '$1') ?? s.replace(/''/g, "'"))

/** Reads the two fields that matter. Other fields are left out, because some give an agent rights. */
export function parseSkill(text: string): Skill {
  const [, head, body] = /^\uFEFF?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n([\s\S]*))?$/.exec(text) ?? [undefined, '', text]
  const field = (name: string) => {
    const [, first, more] = new RegExp(`^${name}:[ \\t]*(.*)((?:\\r?\\n[ \\t]+.*)*)`, 'm').exec(head) ?? []
    return first === undefined ? '' : plain(`${/^[|>][+-]?$/.test(first.trim()) ? '' : first} ${more.replace(/\s+/g, ' ')}`)
  }
  return { name: field('name'), description: field('description').replace(/\s+/g, ' '), body: (body ?? '').trim() }
}

export const writeSkill = (s: Skill) => `---\nname: ${s.name}\ndescription: ${JSON.stringify(s.description)}\n---\n\n${s.body}\n`

/** Text that has the shape of a real key. A skill goes to every agent, so it must not hold one. */
export const SECRET = /-----BEGIN [A-Z ]*PRIVATE KEY-----|\b(sk-[\w-]{20,}|gh[pousr]_\w{30,}|github_pat_\w{30,}|glpat-[\w-]{16,}|AKIA[0-9A-Z]{16}|xox[abprs]-[\w-]{20,}|AIza[\w-]{30,}|tskey-[\w-]{16,}|\d{8,10}:[\w-]{35})/
