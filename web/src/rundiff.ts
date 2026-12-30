// The diff of a run, file by file, and the notes a reviewer leaves on its lines.

export type FileDiff = { path: string; added: number; removed: number; lines: string[]; omitted?: boolean }
export type Note = { path: string; line: string; note: string }

export function diffFiles(text: string): FileDiff[] {
  const files: FileDiff[] = []
  for (const line of text.replace(/\n$/, '').split('\n')) {
    const head = /^diff --git "?a\/.*?"? "?b\/(.*?)"?$/.exec(line)
    if (head) { files.push({ path: head[1], added: 0, removed: 0, lines: [] }); continue }
    const f = files[files.length - 1]
    if (!f) continue
    // The computer says how much changed, without the lines.
    const left = /^orbit-omitted: (\d+) (\d+)$/.exec(line)
    if (left) { f.omitted = true; f.added += Number(left[1]); f.removed += Number(left[2]); continue }
    if (line.startsWith('… the diff goes on')) continue
    f.lines.push(line)
    if (line.startsWith('+') && !line.startsWith('+++')) f.added++
    else if (line.startsWith('-') && !line.startsWith('---')) f.removed++
  }
  return files
}

/** A diff that was cut short does not show every file, so none can be left out of it. */
export const cutShort = (text: string) => text.includes('\n… the diff goes on')

/** What goes back to the harness: the words of the reviewer, then each note with its line. */
export const sendBack = (words: string, notes: Note[]) =>
  [words.trim(), ...notes.map((n) => `${n.path}: \`${n.line.slice(1).trim().slice(0, 120)}\` → ${n.note}`)].filter(Boolean).join('\n').slice(0, 4000)
