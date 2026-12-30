import { describe, expect, it } from 'vitest'
import { cutShort, diffFiles, sendBack } from './rundiff'

const text = 'diff --git a/a.go b/a.go\nindex 1..2 100644\n--- a/a.go\n+++ b/a.go\n@@ -1 +1,2 @@\n-one\n+two\n+three\ndiff --git a/b c.txt b/b c.txt\nnew file mode 100644\n--- /dev/null\n+++ b/b c.txt\n@@ -0,0 +1 @@\n+x\n'

describe('rundiff', () => {
  it('splits a diff into its files and counts the lines', () => {
    expect(diffFiles(text).map((f) => [f.path, f.added, f.removed])).toEqual([['a.go', 2, 1], ['b c.txt', 1, 0]])
    expect(cutShort(text)).toBe(false)
    expect(cutShort(`${text}\n… the diff goes on, read it on the computer\n`)).toBe(true)
  })
  it('lists a file whose lines were left out, with its counts', () => {
    const [big, small] = diffFiles('diff --git a/x.tsbuildinfo b/x.tsbuildinfo\norbit-omitted: 20000 3\ndiff --git a/a.go b/a.go\n@@ -1 +1 @@\n-one\n+two\n')
    expect(big).toMatchObject({ path: 'x.tsbuildinfo', added: 20000, removed: 3, omitted: true, lines: [] })
    expect(small).toMatchObject({ path: 'a.go', added: 1, removed: 1 })
  })
  it('sends the notes with their lines', () => {
    expect(sendBack(' Fix it ', [{ path: 'a.go', line: '+two', note: 'use three' }])).toBe('Fix it\na.go: `two` → use three')
  })
})
