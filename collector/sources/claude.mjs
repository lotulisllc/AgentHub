// Claude Code writes one record per running session in ~/.claude/sessions/<pid>.json, VS Code windows included.
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { compactions, forget } from '../compact.mjs'
import { claudeDir, outOfUsage, parse, plain, processStarts, short, stepAfter, tailLines } from '../util.mjs'

const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
const cache = new Map() // transcript path -> { key, value }
const found = new Map() // session id -> transcript path

export function transcriptOf(root, id, cwd, problems) {
  if (found.has(id)) return found.get(id)
  const there = (p) => { try { statSync(p); return true } catch (e) { if (e.code !== 'ENOENT') problems.push(`${p}: ${e.code}`); return false } }
  const guess = join(root, 'projects', String(cwd).replace(/[^A-Za-z0-9]/g, '-'), `${id}.jsonl`)
  let path = there(guess) ? guess : null
  if (!path) {
    try { for (const d of readdirSync(join(root, 'projects'))) { const p = join(root, 'projects', d, `${id}.jsonl`); if (there(p)) { path = p; break } } } catch (e) { if (e.code !== 'ENOENT') problems.push(`Claude transcripts: ${e.code || e.message}`) }
  }
  if (path) found.set(id, path)
  return path
}
/** What a session last did, from the end of its transcript. */
export function activityOf(lines) {
  let last = '', asks = false, tool = null, step = null, failed = null, reads = null
  const seen = new Set()
  for (const line of lines) {
    const d = parse(line)
    if (!d || d.isSidechain) continue
    const content = d.message?.content
    if (d.type === 'user') {
      asks = false; failed = null
      if (d.permissionMode) reads = d.permissionMode === 'plan'
      if (Array.isArray(content) && content.some((c) => c?.type === 'tool_result')) tool = null; else step = null
      continue
    }
    if (d.type !== 'assistant' || !Array.isArray(content)) continue
    const text = content.map((c) => c?.text || '').join(' ')
    failed = d.isApiErrorMessage ? (d.error === 'rate_limit' || outOfUsage(text) ? 'out of usage' : 'failed') : null
    for (const c of content) {
      if (c?.type === 'text' && c.text?.trim()) { last = plain(c.text); asks = /\?["')*\s]*$/.test(c.text.trim()); tool = null }
      if (c?.type === 'tool_use' && !seen.has(c.id)) { if (c.id) seen.add(c.id); step = stepAfter(step, c.name, c.input); tool = short(c.input?.description || c.input?.file_path || c.name, 120); asks = c.name === 'AskUserQuestion' || c.name === 'ExitPlanMode' }
    }
  }
  return { last, asks, tool, failed, reads, repeats: step?.n || 0 }
}
/** When a session's helper agents last wrote: while they work, its own transcript is silent. */
function helpersAt(path) {
  const dir = join(path.replace(/\.jsonl$/, ''), 'subagents')
  let at = 0
  try { for (const n of readdirSync(dir, { recursive: true })) if (String(n).endsWith('.jsonl')) try { at = Math.max(at, statSync(join(dir, String(n))).mtimeMs) } catch { /* just gone */ } } catch { /* none */ }
  return at
}
// A session's process starts before its record. Linux works its start out from the uptime, which can be some seconds off.
const SLACK = process.platform === 'darwin' ? 3000 : 60000
const UNPROVEN = 2 * 3600000 // a busy record this old, whose process cannot be checked, is not called working

export async function claude(home, { starts = processStarts, now = Date.now() } = {}) {
  const root = claudeDir(home), dir = join(root, 'sessions'), items = [], problems = []
  let names
  try { names = readdirSync(dir) } catch (e) { if (e.code === 'ENOENT') return { items, problems }; throw e }
  const records = []
  for (const name of names) {
    if (!/^\d+\.json$/.test(name)) continue // the .key files beside these are never opened
    const p = join(dir, name)
    try {
      const s = parse(readFileSync(p, 'utf8'))
      if (Number.isInteger(s?.pid) && typeof s.sessionId === 'string') { if (alive(s.pid)) records.push(s) }
      else if (now - statSync(p).mtimeMs > 5000) problems.push(`Session record ${name} could not be understood`) // younger: still being written
    } catch (e) { if (e.code !== 'ENOENT') problems.push(`Session record ${name}: ${e.code || e.message}`) }
  }
  const began = await starts(records.map((r) => r.pid))
  for (const s of records) {
    const start = began.get(s.pid)
    if (start && s.startedAt && start > s.startedAt + SLACK) continue // another program has this number now
    let act = { last: '', asks: false, tool: null, failed: null, reads: null, repeats: 0 }, touched = 0, compacted = 0
    const path = transcriptOf(root, s.sessionId, s.cwd, problems)
    if (path) {
      try {
        const st = statSync(path), key = `${st.size}:${st.mtimeMs}`
        touched = st.mtimeMs
        if (cache.get(path)?.key !== key) cache.set(path, { key, value: activityOf(tailLines(path)) })
        act = cache.get(path).value; compacted = compactions('claude', path)
      } catch (e) { if (e.code === 'ENOENT') found.delete(s.sessionId); else problems.push(`Transcript of "${s.name || s.sessionId}": ${e.code || e.message}`) }
    }
    const busy = s.status === 'busy'
    if (busy && path && now - touched > 300000) touched = Math.max(touched, helpersAt(path))
    const at = Math.max(touched, s.statusUpdatedAt || 0) || s.startedAt || 0
    const state = act.asks || s.status === 'waiting' ? 'needs you' : busy ? (!start && now - at > UNPROVEN ? 'unknown' : 'working') : s.status === 'idle' ? act.failed || 'idle' : 'unknown'
    items.push({ agent: 'Claude', id: s.sessionId, pid: s.pid, title: String(s.name || 'Untitled'), cwd: String(s.cwd || ''), state,
      where: s.entrypoint === 'claude-vscode' ? 'VS Code' : String(s.entrypoint || s.kind || ''), now: state === 'working' ? act.tool : null, last: act.last, at, reads: act.reads, repeats: state === 'working' ? act.repeats : 0, compacted })
  }
  const open = new Set(items.map((i) => i.id))
  for (const [id, p] of found) if (!open.has(id)) { found.delete(id); cache.delete(p); forget(p) }
  return { items, problems: [...new Set(problems)] }
}
