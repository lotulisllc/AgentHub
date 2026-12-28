// Mistral Vibe (VS Code extension and command line) keeps a folder per session in ~/.vibe/logs/session/unified:
// listing-summary.json says how it stands, journal/<number>.jsonl what it does, ../active/<id>.lock.json which process has it open.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { linesFrom, outOfUsage, parse, plain, processStarts, short, stepAfter } from '../util.mjs'

const DAY = 86400000, SLACK = 60000
const WORDS = /"type":"(core_input|action_intent)"\}?\s*$/ // the kind stands last in a record; the others can be megabytes

/** What a session did, after more lines of its journal: { last, step, now }. */
export function workAfter(was, lines) {
  let { last = '', step = null, now = null } = was || {}
  for (const l of lines) {
    if (!WORDS.test(l.slice(-80))) continue
    const d = parse(l), p = d?.payload
    if (d?.type === 'action_intent') {
      const call = p?.request?.call
      if (!call?.name || p.kind === 'hook') continue
      step = stepAfter(step, call.name, call.arguments); now = short(call.arguments?.command || call.arguments?.path || call.name, 120)
    }
    const c = d?.type === 'core_input' ? p?.input?.command : null
    if (c?.type === 'user_message') { step = null; now = null }
    if (c?.type === 'completion_succeeded' && Array.isArray(c.result?.parts)) {
      const text = c.result.parts.filter((x) => x?.type === 'text').map((x) => x.text || '').join(' ')
      if (text.trim()) { last = plain(text); now = null }
    }
  }
  return { last, step, now }
}
export function mistralReader(home, { starts = processStarts, root = join(process.env.VIBE_HOME || join(home, '.vibe'), 'logs', 'session') } = {}) {
  const files = new Map() // session folder -> { key, entry, journal, end, work }
  const mtime = (p) => { try { return statSync(p).mtimeMs } catch { return 0 } }
  /** The journals with something in them, oldest first: [{ path, size, at }]. Vibe begins a new one now and then, and drops old ones. */
  function journalsOf(dir) {
    let names; try { names = readdirSync(join(dir, 'journal')) } catch { return [] }
    return names.filter((x) => x.endsWith('.jsonl')).sort().flatMap((n) => { try { const path = join(dir, 'journal', n), st = statSync(path); return st.size ? [{ path, size: st.size, at: st.mtimeMs }] : [] } catch { return [] } })
  }
  /** Reads what was added since the last look: the rest of the journal it was in, then those begun after it. */
  function catchUp(f, journals) {
    const at = journals.findIndex((j) => j.path === f.journal && j.size >= f.end)
    if (at < 0) f.work = undefined // the first look, or it cannot be told what was missed
    for (const [i, j] of (at < 0 ? journals.slice(-1) : journals.slice(at)).entries()) {
      const from = at >= 0 && i === 0 ? f.end : 0
      if (j.path === f.journal && from === j.size) continue
      const { lines, end } = linesFrom(j.path, from, 8 * 1024 * 1024)
      Object.assign(f, { journal: j.path, end, work: workAfter(f.work, lines) })
    }
  }
  return async (now = Date.now()) => {
    const items = [], problems = [], found = []
    let names
    try { names = readdirSync(join(root, 'unified'), { withFileTypes: true }) } catch (e) { if (e.code === 'ENOENT') return { items, problems }; throw e }
    const look = (name, always) => {
      const dir = join(root, 'unified', name), path = join(dir, 'listing-summary.json')
      try {
        const st = statSync(path), key = `${st.size}:${st.mtimeMs}`, journals = journalsOf(dir), at = Math.max(st.mtimeMs, ...journals.map((j) => j.at))
        if (now - at >= DAY && !always) return
        let f = files.get(dir)
        if (f?.key !== key) {
          const entry = parse(readFileSync(path, 'utf8'))?.entry
          if (!entry?.session?.status?.type) { if (now - st.mtimeMs > 5000) problems.push(`${path}: could not be understood`); return }
          f = { ...f, key, entry }
        }
        found.push({ name, dir, f, at, journals }); files.set(dir, f)
      } catch (e) { if (e.code !== 'ENOENT') problems.push(`${path}: ${e.code || e.message}`) } // none yet: the session has only just begun
    }
    for (const n of names) if (n.isDirectory() && !n.name.startsWith('.')) look(n.name)
    // A helper agent has a session of its own. It counts for the session it works for, whose own records are silent meanwhile.
    const isHelper = (x) => x.f.entry.identity?.kind === 'subagent' || !!x.f.entry.session.parentSessionId, helpers = new Map()
    for (const x of found) if (isHelper(x)) { const id = x.f.entry.session.rootSessionId; helpers.set(id, Math.max(helpers.get(id) || 0, x.at)) }
    for (const id of helpers.keys()) if (names.some((n) => n.name === id) && !found.some((x) => x.name === id)) look(id, true) // quiet for a day, but its helper is not
    const seen = new Set(found.map((x) => x.dir))
    for (const d of files.keys()) if (!seen.has(d)) files.delete(d)
    const open = found.filter((x) => !isHelper(x) && x.f.entry.session.status.type !== 'archived')
    const locks = new Map(open.filter((x) => /^(running|blocked)$/.test(x.f.entry.session.status.type)).map((x) => { const id = x.f.entry.session.id; let l = null; try { l = parse(readFileSync(join(root, 'active', `${id}.lock.json`), 'utf8')) } catch { /* not open */ } return [id, l] }))
    const pids = [...locks.values()].map((l) => l?.process_id).filter(Number.isInteger), began = await starts(pids)
    const alive = (l) => {
      if (!Number.isInteger(l?.process_id)) return false
      try { process.kill(l.process_id, 0) } catch (e) { if (e.code !== 'EPERM') return false }
      const start = began.get(l.process_id), took = Date.parse(l.acquired_at)
      return !start || !took || start <= took + SLACK // else another program has this number now
    }
    for (const { dir, f, at: own, journals } of open) {
      const s = f.entry.session, cwd = f.entry.metadata?.cwd, at = Math.max(own, helpers.get(s.id) || 0)
      try {
        catchUp(f, journals)
      } catch (e) { if (e.code !== 'ENOENT') problems.push(`${dir}: ${e.code || e.message}`) }
      const status = s.status.type, live = alive(locks.get(s.id)), busy = status === 'running' || status === 'blocked'
      const state = busy && !live ? (now - at > 10000 ? 'stalled' : 'working') : status === 'running' ? 'working' : status === 'blocked' ? 'needs you' : status === 'failed' ? (outOfUsage(s.status.message) ? 'out of usage' : 'failed') : status === 'idle' ? 'done' : 'unknown'
      items.push({ agent: 'Mistral', id: String(s.id), pid: live ? locks.get(s.id).process_id : null, title: short(s.title || s.preview || 'Mistral session', 80), cwd: String(cwd || ''), state, where: '', now: state === 'working' ? f.work?.now || null : null,
        last: state === 'failed' || state === 'out of usage' ? short(s.status.message) : f.work?.last || '', at, repeats: state === 'working' ? f.work?.step?.n || 0 : 0 })
    }
    return { items: items.sort((a, b) => b.at - a.at), problems }
  }
}
