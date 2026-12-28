// Codex (VS Code extension, CLI and exec) writes one rollout file per session under ~/.codex/sessions/Y/M/D.
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { compactions, forget } from '../compact.mjs'
import { codexDir, firstLine, linesFrom, outOfUsage, parse, plain, stepAfter } from '../util.mjs'

const DAY = 86400000
const STALE = 10 * 60000 // a turn that has written nothing for this long is not called working
const FULL = 60000 // how often every date folder is looked through; between, only the newest and the files already known

/** A session's turn after `lines`, from what was known before them. open: true, false, or null when nothing says. */
export function turnOf(lines, { open = null, last = '', step = null, failed = null, reads = null } = {}) {
  for (const line of lines) {
    const d = parse(line), p = d?.payload
    if (!p) continue
    if (d.type === 'turn_context' && p.sandbox_policy) reads = p.sandbox_policy.type === 'read-only'
    if (p.type === 'task_started') { open = true; step = null; failed = null }
    if (p.type === 'error') failed = outOfUsage(JSON.stringify([p.codex_error_info, p.message])) ? 'out of usage' : 'failed'
    if (/^(function|custom_tool)_call$/.test(p.type)) { step = stepAfter(step, p.name, p.arguments ?? p.input); failed = null }
    if (p.type === 'task_complete') { open = false; if (p.last_agent_message) last = plain(p.last_agent_message) }
    if (p.type === 'turn_aborted') open = false
    if (p.type === 'message' && p.role === 'assistant' && Array.isArray(p.content)) { failed = null; last = plain(p.content.map((c) => c?.text || '').join(' ')) || last }
  }
  return { open, last, step, failed, reads }
}
/** The turn from the end of a file: reads further back until something says whether a turn is open. */
export function readTurn(path, size) {
  for (let max = 256 * 1024; ; max *= 8) {
    const { lines, end } = linesFrom(path, 0, max), t = turnOf(lines)
    if (t.open !== null || max >= size || max > 128 * 1024 * 1024) return { ...t, end }
  }
}
export function codexReader(home, { runs = () => false } = {}) { // runs(id): whether a command of this chat is running
  const root = codexDir(home), sessions = join(root, 'sessions'), files = new Map()
  let names = new Map(), namesKey = '', walked = 0
  const list = (d) => { try { return readdirSync(d, { withFileTypes: true }) } catch (e) { if (e.code === 'ENOENT') return []; throw e } }

  function discover(now, problems) {
    const all = now - walked >= FULL, paths = new Set(files.keys())
    const newest = (d) => { const x = list(d).filter((n) => n.isDirectory()).map((n) => n.name).sort().reverse(); return (all ? x : x.slice(0, 2)).map((n) => join(d, n)) }
    for (const y of newest(sessions)) for (const m of newest(y)) for (const d of newest(m)) {
      try { for (const n of list(d)) if (n.name.endsWith('.jsonl')) paths.add(join(d, n.name)) } catch (e) { problems.push(`${d}: ${e.code}`) }
    }
    if (all) walked = now
    return paths
  }
  return (now = Date.now()) => {
    const items = [], problems = []
    try {
      const st = statSync(join(root, 'session_index.jsonl')), key = `${st.size}:${st.mtimeMs}`
      if (key !== namesKey) {
        const next = new Map()
        for (const l of readFileSync(join(root, 'session_index.jsonl'), 'utf8').split('\n')) { const d = parse(l); if (d?.id) next.set(d.id, d.thread_name) }
        names = next; namesKey = key
      }
    } catch (e) { if (e.code !== 'ENOENT') problems.push(`Codex session names: ${e.code || e.message}`) }
    for (const p of discover(now, problems)) {
      let st
      try { st = statSync(p) } catch (e) { files.delete(p); if (e.code !== 'ENOENT') problems.push(`${p}: ${e.code}`); continue }
      if (now - st.mtimeMs >= DAY) { files.delete(p); forget(p); continue }
      if (!st.size) continue // Codex ended before it began: there is nothing to show
      const key = `${st.size}:${st.mtimeMs}`
      let f = files.get(p)
      try {
        if (!f || st.size < f.end) f = { meta: parse(firstLine(p))?.payload, ...readTurn(p, st.size), key }
        else if (f.key !== key) { const { lines, end } = linesFrom(p, f.end); f = { ...f, ...turnOf(lines, f), end, key } }
        if (!f.meta) f.meta = parse(firstLine(p))?.payload
        files.set(p, f); f.compacted = compactions('codex', p)
      } catch (e) { problems.push(`${p}: ${e.code || e.message}`); continue }
      const { meta, open, last, step, failed, reads } = f, quiet = now - st.mtimeMs > STALE && !runs(String(meta?.id))
      if (!meta?.id) { if (now - st.mtimeMs > 5000) problems.push(`${p}: could not be understood`); continue }
      const src = typeof meta.originator === 'string' ? meta.originator : typeof meta.source === 'string' ? meta.source : ''
      items.push({ agent: 'Codex', id: String(meta.id), title: String(names.get(meta.id) || (/exec/.test(src) ? 'Automated Codex run' : 'Codex session')), cwd: String(meta.cwd || ''),
        state: open === null ? 'unknown' : !open ? failed || 'done' : quiet ? 'stalled' : 'working', where: /vscode/i.test(src) ? 'VS Code' : src.replace('codex_', ''), now: null, last, at: st.mtimeMs, reads, repeats: open ? step?.n || 0 : 0, compacted: f.compacted })
    }
    return { items: items.sort((a, b) => b.at - a.at), problems }
  }
}
