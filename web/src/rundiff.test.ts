import { describe, expect, it } from 'vitest'
import { bared, cutShort, diffFiles, folded, hunksOf, pairs, picked, risks, sendBack, tokens } from './rundiff'

const text = 'diff --git a/a.go b/a.go\nindex 1..2 100644\n--- a/a.go\n+++ b/a.go\n@@ -1 +1,2 @@\n-one\n+two\n+three\ndiff --git a/b c.txt b/b c.txt\nnew file mode 100644\n--- /dev/null\n+++ b/b c.txt\n@@ -0,0 +1 @@\n+x\n'

describe('rundiff', () => {
  it('splits a diff into its files and counts the lines', () => {
    expect(diffFiles(text).map((f) => [f.path, f.added, f.removed])).toEqual([['a.go', 2, 1], ['b c.txt', 1, 0]])
    expect(cutShort(text)).toBe(false)
    expect(cutShort(`${text}\n… the diff goes on, read it on the computer\n`)).toBe(true)
  })
  it('knows the diff of an office folder, whose lines stayed on the computer', () => {
    // What veil.bare in orbit-link lets through.
    const bare = 'diff --git a/a.go b/a.go\n--- a/a.go\n+++ b/a.go\n@@ @@\n-\n+\n'
    expect(bared(bare)).toBe(true)
    expect(bared(text)).toBe(false)
    expect(diffFiles(bare).map((f) => [f.path, f.added, f.removed])).toEqual([['a.go', 1, 1]])
  })
  it('lists a file whose lines were left out, with its counts', () => {
    const [big, small] = diffFiles('diff --git a/x.tsbuildinfo b/x.tsbuildinfo\norbit-omitted: 20000 3\ndiff --git a/a.go b/a.go\n@@ -1 +1 @@\n-one\n+two\n')
    expect(big).toMatchObject({ path: 'x.tsbuildinfo', added: 20000, removed: 3, omitted: true, lines: [] })
    expect(small).toMatchObject({ path: 'a.go', added: 1, removed: 1 })
  })
  it('sends the notes with their lines', () => {
    expect(sendBack(' Fix it ', [{ path: 'a.go', line: '+two', note: 'use three' }])).toBe('Fix it\na.go: `two` → use three')
  })
  it('names each hunk by its line numbers alone and numbers both sides', () => {
    const [f] = diffFiles('diff --git a/a.go b/a.go\n@@ -3,3 +3,4 @@ func secret()\n same\n-old\n+new\n+more\n same\n')
    const [h] = hunksOf(f)
    expect(h.range).toBe('-3,3 +3,4')
    expect(h.rows.map((r) => [r.old, r.new])).toEqual([[3, 3], [4, undefined], [undefined, 4], [undefined, 5], [5, 6]])
    expect(pairs(h.rows).map(([a, b]) => [a?.l, b?.l])).toEqual([[' same', ' same'], ['-old', '+new'], [undefined, '+more'], [' same', ' same']])
  })
  it('keeps what is ticked, and drops a file of which no hunk is left', () => {
    const ranges = { a: ['1', '2'], b: ['1', '2'], c: ['1'] }
    expect(picked(['a', 'b', 'c'], [], ranges, { a: ['1'], b: ['1', '2'] })).toEqual({ paths: ['a', 'c'], hunks: [{ path: 'a', keep: ['2'] }], left: 2 })
  })
  it('points at what to read first and folds what a tool wrote', () => {
    const files = diffFiles('diff --git a/go.mod b/go.mod\n+x\ndiff --git a/a/auth_test.go b/a/auth_test.go\n-func TestA() {}\ndiff --git a/migrations/1.sql b/migrations/1.sql\n+x\ndiff --git a/pnpm-lock.yaml b/pnpm-lock.yaml\n+x\n')
    expect(risks(files).map((r) => r.code)).toEqual(['migration', 'deps', 'tests'])
    expect(files.map(folded)).toEqual(['', '', '', 'generated'])
  })
  it('colours a line without changing its words', () => {
    const line = 'const a = "x // y" + 12 // note'
    const out = tokens(line, 'a.ts')
    expect(out.map((x) => x.t).join('')).toBe(line)
    expect(out.filter((x) => x.c).map((x) => x.c)).toEqual(['k', 's', 'n', 'c'])
    expect(sendBack('', [], ['tests'])).toBe('- Tests are missing or weak.')
  })
})
