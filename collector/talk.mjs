// What a person asked in a chat that is on the board, and what its agent last said, for another agent to go on with.
import { lastSummary } from './compact.mjs'
import { closeSync, openSync, readSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { transcriptOf } from './sources/claude.mjs'
import { claudeDir, codexDir, linesFrom, parse } from './util.mjs'

const HEAD = 4 * 1024 * 1024, TAIL = 32 * 1024 * 1024, KEEP = 10, LONG = 20000, SUM = 60000 // characters of one request or answer, and of an agent's own summary
const NOT_ASKED = /^\s*(<\/?[a-z][\w-]*[\s>]|# AGENTS\.md)/i // what the editor or the agent itself put there, not the person
const textOf = (content, kind) => (typeof content === 'string' ? [content] : Array.isArray(content) ? content.filter((c) => c?.type === kind).map((c) => c.text || '') : []).filter((t) => t.trim() && !NOT_ASKED.test(t)).join('\n').trim()
/** { asked, last } from a session's records, by the agent that wrote them. */
export const TALK = {
  claude(d, t) {
    if (d.isCompactSummary && !d.isSidechain) t.sum(textOf(d.message?.content, 'text'))
    if (d.isSidechain || d.isMeta || d.isCompactSummary) return
    if (d.type === 'user' && (!d.origin?.kind || d.origin.kind === 'human') && !(Array.isArray(d.message?.content) && d.message.content.some((c) => c?.type === 'tool_result'))) t.ask(textOf(d.message?.content, 'text'))
    if (d.type === 'assistant' && !d.isApiErrorMessage) t.say(textOf(d.message?.content, 'text'))
  },
  codex(d, t) {
    const p = d.type === 'response_item' && d.payload; if (p?.type !== 'message') return
    if (p.role === 'user') t.ask(textOf(p.content, 'input_text')); if (p.role === 'assistant') t.say(textOf(p.content, 'output_text'))
  },
  mistral(d, t) {
    const c = d.type === 'core_input' ? d.payload?.input?.command : null
    if (c?.type === 'user_message') t.ask(textOf(c.content, 'text')); if (c?.type === 'completion_succeeded') t.say(textOf(c.result?.parts, 'text'))
  },
}
/** Takes a session's lines one by one and keeps only what is needed: the first request, the latest ones, the last answer, and what the agent itself summed up when it was last compacted. */
function listener(source) {
  let first = null, n = 0, last = '', sum = ''; const recent = []
  const t = { ask: (s) => { if (!s || s === (recent.at(-1) ?? first)) return; n += 1; const x = s.slice(0, LONG); if (first === null) { first = x; return } recent.push(x); if (recent.length > KEEP - 1) recent.shift() }, say: (s) => { if (s) last = s.slice(0, LONG) }, sum: (s) => { if (s) sum = s.slice(0, SUM) } }
  return { take: (l) => { const d = parse(l); if (d && typeof d === 'object') TALK[source](d, t) },
    done: () => ({ asked: first === null ? [] : [first, ...(n > KEEP ? [`[${n - KEEP} requests between these are left out]`] : []), ...recent], last, ...(sum ? { summary: sum } : {}) }) }
}
export function talkFrom(source, lines) { const t = listener(source); for (const l of lines) t.take(l); return t.done() }
/** Reads the start of the first file and the end of the last ones, TAIL bytes in all. Files are given oldest first. */
function hear(source, files) {
  const t = listener(source), parts = []; let room = TAIL
  for (const path of [...files].reverse()) { const { size } = statSync(path); parts.unshift({ path, size, from: Math.max(0, size - room) }); room -= size; if (room <= 0) break }
  const top = files[0], cut = parts[0]?.path === top ? parts[0].from : parts.length ? statSync(top).size : 0 // what of the first file is not read below
  if (cut) {
    const fd = openSync(top, 'r'), buf = Buffer.alloc(Math.min(HEAD, cut))
    try { readSync(fd, buf, 0, buf.length, 0) } finally { closeSync(fd) }
    for (const l of buf.toString('utf8', 0, buf.lastIndexOf(10) + 1).split('\n')) if (l) t.take(l)
  }
  for (const p of parts) for (const l of linesFrom(p.path, 0, p.size - p.from).lines) t.take(l)
  return t.done()
}
/** What Claude summed up last in one of its sessions, for one that was started from the hub. */
export function summed(home, id, cwd) { try { const p = transcriptOf(claudeDir(home), id, cwd, []); return p ? lastSummary(p)?.slice(0, SUM) : undefined } catch { return undefined } }
export function talk(home, source, item) {
  let files = []
  if (source === 'claude') files = [transcriptOf(claudeDir(home), item.id, item.cwd, [])]
  if (source === 'codex') { const root = join(codexDir(home), 'sessions'); files = readdirSync(root, { recursive: true }).filter((x) => String(x).endsWith(`${item.id}.jsonl`)).slice(0, 1).map((n) => join(root, String(n))) }
  if (source === 'mistral') { const dir = join(process.env.VIBE_HOME || join(home, '.vibe'), 'logs', 'session', 'unified', item.id, 'journal'); files = readdirSync(dir).filter((n) => n.endsWith('.jsonl')).sort().map((n) => join(dir, n)) }
  const said = hear(source, files.filter(Boolean)), sum = source === 'claude' && files[0] ? lastSummary(files[0]) : null
  return sum ? { ...said, summary: sum.slice(0, SUM) } : said // the latest one, also when it lies in the middle that is not read
}
