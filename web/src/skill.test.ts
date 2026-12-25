import { describe, expect, it } from 'vitest'
import { canRun, filePath, parseSkill, SECRET, writeSkill } from './skill'

describe('SKILL.md', () => {
  it('is read the way people write it', () => {
    expect(parseSkill('---\nname: deploy\ndescription: >\n  First line\n  second line\nallowed-tools: Bash\n---\n\n# Steps\n')).toEqual({ name: 'deploy', description: 'First line second line', body: '# Steps' })
    expect(parseSkill("---\r\nname: 'x'\r\ndescription: It''s: fine\r\n---\r\nB")).toEqual({ name: 'x', description: "It''s: fine", body: 'B' })
    expect(parseSkill('Only text\n---\nmore')).toEqual({ name: '', description: '', body: 'Only text\n---\nmore' })
  })
  it('survives being written and read again', () => {
    const s = { name: 'a', description: 'Say "hi": \\ now', body: 'one\n\n---\ntwo' }
    expect(parseSkill(writeSkill(s))).toEqual(s)
  })
  it('knows real keys from words about keys', () => {
    expect(SECRET.test(`sk-ant-${'a'.repeat(30)}`)).toBe(true)
    for (const x of ['Put the key in ${API_KEY}', 'task-force-is-a-long-word-here', 'sk-short']) expect(SECRET.test(x), x).toBe(false)
  })
  it('knows which file names are safe on every computer', () => {
    for (const x of ['a.md', 'references/easing curves.md', 'scripts/run.py', '[id].tsx', '__init__.py']) expect(filePath(x), x).toBe(true)
    for (const x of ['../a', '/a', 'a/', '.env', 'a/.git/b', 'CON', 'a/nul.txt', 'x/skill.md', 'a.', 'a:b', 'a\\b']) expect(filePath(x), x).toBe(false)
  })
  it('marks everything that is not a usual text as something that can run', () => {
    for (const x of ['a.sh', 'scripts/run.py', 'x/install', 'a.mjs', 'a.svg', 'Makefile', 'readme.sh']) expect(canRun(x), x).toBe(true)
    for (const x of ['README.md', 'LICENSE', 'data/a.json', 'a.CSV', 'x/LICENSE-MIT']) expect(canRun(x), x).toBe(false)
  })
})
