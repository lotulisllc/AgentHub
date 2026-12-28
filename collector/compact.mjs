// How often a session was compacted: its agent ran out of room and went on with a summary of what came before.
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

// Each agent writes one record of its own for it. Inside the text of a chat these quotes would be escaped.
const MARK = { claude: Buffer.from('"subtype":"compact_boundary"'), codex: Buffer.from('"type":"compacted","payload"') }
const PART = 4 * 1024 * 1024, BEFORE = 65536
const known = new Map() // file -> { ino, end, n, at, tail }: only what was added is read. at: where the last one stands, tail: the bytes before `end`
const bytes = (fd, from, size) => { const b = Buffer.alloc(Math.max(0, size)); return b.subarray(0, readSync(fd, b, 0, b.length, from)) }
/** Whether the mark at `at` belongs to the record itself, and not to something inside it, such as what a tool was given. */
function own(fd, at) {
  const from = Math.max(0, at - BEFORE), b = bytes(fd, from, at - from), line = b.lastIndexOf(10) + 1; if (from && !line) return false
  try { if (JSON.parse(`${b.toString('utf8', line)}"_":0}`).isSidechain === true) return false } catch { return false }
  const rest = bytes(fd, at, BEFORE), stop = rest.indexOf(10); try { return stop < 0 || JSON.parse(`{${rest.toString('utf8', 0, stop)}`).isSidechain !== true } catch { return true } // a helper's own does not count
}
function look(source, path) {
  const mark = MARK[source], fd = openSync(path, 'r'), lap = mark.length - 1
  try {
    const { size, ino, mtimeMs } = fstatSync(fd), old = known.get(path); if (old && old.ino === ino && old.end === size && old.mtimeMs === mtimeMs) return old
    const same = old && old.ino === ino && size >= old.end && bytes(fd, old.end - old.tail.length, old.tail.length).equals(old.tail) // else another file is in its place
    let { end, n, at } = same ? old : { end: 0, n: 0, at: -1 }; const buf = Buffer.alloc(Math.min(PART, size - end) + lap)
    while (end < size) { // a mark that lies across two parts is found in the second
      const from = Math.max(0, end - lap), got = readSync(fd, buf, 0, Math.min(buf.length, size - from), from), b = buf.subarray(0, got); if (from + got <= end) break
      for (let i = b.indexOf(mark); i >= 0; i = b.indexOf(mark, i + mark.length)) if (own(fd, from + i)) { n += 1; at = from + i }
      end = from + got
    }
    const k = { ino, mtimeMs, end, n, at, tail: bytes(fd, Math.max(0, end - 256), Math.min(end, 256)) }; known.set(path, k); return k
  } finally { closeSync(fd) }
}
export const compactions = (source, path) => look(source, path).n
/** What Claude itself summed up when it was last compacted, or null. It stands right after the mark, wherever that is in a long file. */
export function lastSummary(path) {
  const { at } = look('claude', path); if (at < 0) return null
  const fd = openSync(path, 'r'); let text; try { text = bytes(fd, at, 1024 * 1024).toString('utf8') } finally { closeSync(fd) }
  for (const l of text.split('\n').slice(1)) if (l.includes('"isCompactSummary":true')) try { const d = JSON.parse(l), c = d.message?.content; if (d.isCompactSummary && !d.isSidechain) return typeof c === 'string' ? c : (c || []).filter((x) => x?.type === 'text').map((x) => x.text).join('\n') } catch { /* half written */ }
  return null
}
export const forget = (path) => known.delete(path)
