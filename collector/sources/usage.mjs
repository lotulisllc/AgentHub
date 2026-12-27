// How much of each agent's plan is used, as the agent itself last wrote it down, and the tokens of the last 24 hours.
// Claude Code keeps its last look at the plan's limits in ~/.claude.json; Codex writes them into a session after each answer;
// Mistral Vibe keeps no limits. Nothing is asked of any service.
import { open, readFile, readdir, stat } from 'node:fs/promises'
import { join } from 'node:path'
import { claudeDir, claudeFile as claudeSettings, codexDir, parse } from '../util.mjs'

const HOUR = 3600000, DAY = 24 * HOUR, CHUNK = 1024 * 1024, MAX_LINE = 32 * CHUNK
const num = (v) => typeof v === 'number' && Number.isFinite(v) ? v : 0
const when = (v) => { const t = typeof v === 'number' ? v : Date.parse(v || ''); return Number.isFinite(t) ? t : null }
/** Reads the whole lines after byte `from`, a piece at a time so that nothing else here has to wait. Gives where the next read starts. */
async function eachLine(path, from, size, f) {
  const file = await open(path, 'r')
  try {
    let at = from, done = at, parts = [], length = 0
    while (at < size) {
      const buf = Buffer.allocUnsafe(Math.min(CHUNK, size - at)), { bytesRead } = await file.read(buf, 0, buf.length, at)
      if (!bytesRead) break
      let start = 0, end
      const piece = buf.subarray(0, bytesRead)
      while ((end = piece.indexOf(10, start)) >= 0) {
        if (length <= MAX_LINE) f(parts.length ? Buffer.concat([...parts, piece.subarray(start, end)]) : piece.subarray(start, end))
        parts = []; length = 0; start = end + 1; done = at + start
      }
      length += bytesRead - start
      if (length <= MAX_LINE) parts.push(piece.subarray(start)); else parts = [] // too long to be one of these
      at += bytesRead
    }
    return done
  } finally { await file.close() }
}
/** Every .jsonl file under `dir` written to since `since`: [{ path, size, at }]. */
async function filesSince(dir, since) {
  let names; try { names = await readdir(dir, { recursive: true }) } catch (e) { if (e.code === 'ENOENT') return []; throw e }
  const out = []
  for (const n of names) if (n.endsWith('.jsonl')) try { const s = await stat(join(dir, n)); if (s.mtimeMs >= since) out.push({ path: join(dir, n), size: s.size, at: s.mtimeMs }) } catch { /* just gone */ }
  return out
}
/** Claude's limits from its settings file, or null. Of that file only this one entry is used. */
export function claudeLimits(text) {
  const c = parse(text)?.cachedUsageUtilization, u = c?.utilization, at = when(c?.fetchedAtMs)
  if (!u || !at) return null
  const listed = (Array.isArray(u.limits) ? u.limits : []).filter((l) => typeof l?.percent === 'number').map((l) => ({ name: /week/.test(`${l.kind} ${l.group}`) ? 'week' : /session|hour/.test(`${l.kind} ${l.group}`) ? '5 hours' : 'plan', only: typeof l.scope?.model?.display_name === 'string' ? l.scope.model.display_name.slice(0, 40) : null, used: l.percent, resets: when(l.resets_at) }))
  const plain = [['five_hour', '5 hours'], ['seven_day', 'week'], ['seven_day_opus', 'week', 'Opus'], ['seven_day_sonnet', 'week', 'Sonnet']].filter(([k]) => typeof u[k]?.utilization === 'number').map(([k, name, only = null]) => ({ name, only, used: u[k].utilization, resets: when(u[k].resets_at) }))
  return { at, limits: listed.length ? listed : plain }
}
const span = (min) => min === 10080 ? 'week' : min % 1440 === 0 ? `${min / 1440} days` : min % 60 === 0 ? `${min / 60} hours` : `${min} minutes`
/** Codex's limits from one of its records. */
export function codexLimits(r, at) {
  return [r?.primary, r?.secondary].filter((w) => typeof w?.used_percent === 'number').map((w) => ({ name: num(w.window_minutes) ? span(w.window_minutes) : 'plan', at, only: r.limit_id && r.limit_id !== 'codex' ? String(r.limit_name || r.limit_id).slice(0, 40) : null, used: w.used_percent,
    resets: typeof w.resets_at === 'number' ? w.resets_at * 1000 : typeof w.resets_in_seconds === 'number' ? at + w.resets_in_seconds * 1000 : null }))
}
export function usageReader(home, { vibe = join(process.env.VIBE_HOME || join(home, '.vibe'), 'logs', 'session', 'unified') } = {}) {
  const spent = { Claude: new Map(), Codex: new Map() } // one entry an answer: key -> [time, new input, from cache, output, session]
  const ends = new Map(), limits = new Map() // file -> { end, totals, n, at }; Codex's limit id -> { at, limits }
  let claudeFile = { key: '', value: null }
  async function follow(files, take) {
    for (const f of files) {
      const was = ends.get(f.path), state = was && was.end <= f.size ? was : { end: 0, n: 0, totals: '' }
      if (state.end < f.size) try { state.end = await eachLine(f.path, state.end, f.size, (l) => take(l, f, state)) } catch (e) { if (e.code !== 'ENOENT') throw e }
      state.at = f.at; ends.set(f.path, state)
    }
  }
  const claude = (l, f, state, since) => {
    if (!l.includes('"usage"') || !l.includes('"assistant"')) return
    const d = parse(l.toString('utf8')), u = d?.message?.usage, at = when(d?.timestamp)
    if (d?.type !== 'assistant' || !u || !at || at < since) return
    // One answer is written as several lines with the same id, and copied when a session is continued in another file. The last one counts.
    spent.Claude.set(d.message.id || `${f.path}:${state.n += 1}`, [at, num(u.input_tokens) + num(u.cache_creation_input_tokens), num(u.cache_read_input_tokens), num(u.output_tokens), d.sessionId || f.path])
  }
  const codex = (l, f, state, since) => {
    if (!state.session && l.includes('"session_meta"')) { const m = parse(l.toString('utf8')); if (m?.type === 'session_meta' && m.payload?.id) state.session = String(m.payload.id) }
    if (!l.includes('"token_count"')) return
    const d = parse(l.toString('utf8')), p = d?.payload, at = when(d?.timestamp)
    if (p?.type !== 'token_count' || !at) return
    if (p.rate_limits) { const id = String(p.rate_limits.limit_id || 'codex'), now = codexLimits(p.rate_limits, at); if (now.length && at >= (limits.get(id)?.at || 0)) limits.set(id, { at, limits: now }) }
    const u = p.info?.last_token_usage, totals = JSON.stringify(p.info?.total_token_usage ?? null)
    if (!u || totals === state.totals) return // the same figures written again
    state.totals = totals; state.n += 1
    const key = `${d.timestamp} ${totals}` // a session that goes on in another file has its history copied there
    if (at >= since && !spent.Codex.has(key)) spent.Codex.set(key, [at, num(u.input_tokens) - num(u.cached_input_tokens), num(u.cached_input_tokens), num(u.output_tokens), state.session || f.path])
  }
  const sum = (name) => { const t = { in: 0, cached: 0, out: 0 }, s = new Set(); for (const [, a, b, c, id] of spent[name].values()) { t.in += a; t.cached += b; t.out += c; s.add(id) } return s.size ? { ...t, sessions: s.size, whole: false } : null }
  async function mistral(since) {
    let names; try { names = await readdir(vibe) } catch (e) { if (e.code === 'ENOENT') return null; throw e }
    const t = { in: 0, cached: 0, out: 0, sessions: 0, whole: true } // it keeps one count a session, without times
    for (const n of names) {
      const p = join(vibe, n, 'listing-summary.json')
      try { if ((await stat(p)).mtimeMs < since) continue; const u = parse(await readFile(p, 'utf8'))?.entry?.session?.tokenUsage; if (!u) continue; t.in += num(u.inputTokens) - num(u.cachedInputTokens); t.cached += num(u.cachedInputTokens); t.out += num(u.outputTokens); t.sessions += 1 } catch (e) { if (e.code !== 'ENOENT' && e.code !== 'ENOTDIR') throw e }
    }
    return t.sessions ? t : null
  }
  return async (now = Date.now()) => {
    const since = now - DAY, problems = [], items = []
    const part = async (name, f) => { try { await f() } catch (e) { problems.push(`${name}'s usage: ${e.code || e.message}`) } }
    await part('Claude', async () => {
      const files = await filesSince(join(claudeDir(home), 'projects'), since)
      await follow(files, (l, f, s) => claude(l, f, s, since))
      const p = claudeSettings(home)
      try { const s = await stat(p), key = `${s.size}:${s.mtimeMs}`; if (claudeFile.key !== key) claudeFile = { key, value: claudeLimits(await readFile(p, 'utf8')) } } catch (e) { if (e.code !== 'ENOENT') throw e; claudeFile = { key: '', value: null } }
    })
    await part('Codex', async () => {
      const files = (await filesSince(join(codexDir(home), 'sessions'), now - 8 * DAY)).sort((a, b) => a.at - b.at)
      await follow(files, (l, f, s) => codex(l, f, s, since))
    })
    let vibes = null; await part('Mistral', async () => { vibes = await mistral(since) })
    for (const m of Object.values(spent)) for (const [k, v] of m) if (v[0] < since) m.delete(k)
    for (const [p, s] of ends) if (s.at < now - 9 * DAY) ends.delete(p)
    const add = (agent, at, list, tokens) => { if (list.length || tokens) items.push({ agent, at, limits: list, tokens }) }
    add('Claude', claudeFile.value?.at ?? null, claudeFile.value?.limits || [], sum('Claude'))
    const known = [...limits.values()]; add('Codex', known.length ? Math.max(...known.map((x) => x.at)) : null, known.flatMap((x) => x.limits), sum('Codex'))
    add('Mistral', null, [], vibes)
    return { items, problems }
  }
}
