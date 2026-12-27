// What is on the board, from what the computers said. No page here, so the tests can run it.
export const folder = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || ''
export const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
export const ago = (t, now = Date.now()) => {
  if (!t) return ''
  const s = Math.max(0, (now - new Date(t)) / 1000)
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`
}
export const data = (m, s) => m.sources[s]?.data
export const fresh = (m, s) => !!(m.online && m.sources[s]?.fresh)
export const sessions = (m, s) => data(m, s)?.items || []
export const CHATS = ['claude', 'codex', 'mistral'], AGENTS = ['tasks', ...CHATS] // the sources that hold agents at work
export const NAMES = { tasks: 'tasks', claude: 'Claude sessions', codex: 'Codex sessions', mistral: 'Mistral sessions', git: 'git work', docs: 'documents', work: 'orders and lanes' }
/** Sources a connected computer has not answered for yet. */
export const awaited = (m) => m.online ? Object.keys(NAMES).filter((s) => !m.sources[s] && (!m.reads?.length || m.reads.includes(s))) : []

const FEEDS = { queue: ['work'], work: [...AGENTS, 'work'], idle: CHATS, git: ['git'], done: ['tasks', 'work'] } // the sources behind each column; Needs you has all
/** What an empty column still waits for, in words, or null when everything behind it was read. */
export function reading(all, col) {
  if (!all.length) return 'Connecting'
  const names = new Set(), on = new Set()
  for (const m of all) for (const s of awaited(m)) if (!FEEDS[col] || FEEDS[col].includes(s)) { names.add(s === 'git' ? 'the git state of your projects' : NAMES[s]); on.add(m.name) }
  return names.size ? `Reading ${[...names].join(', ')} on ${[...on].join(', ')}.${names.has('the git state of your projects') ? ' The first time after a start this can take a minute or more' : ''}` : null
}

/** Machines whose orders are shown. Machines that name the same queue hold one queue: the freshest reading of it is used. */
export function orderSources(all) {
  const best = new Map()
  const newer = (a, b) => (fresh(a, 'work') - fresh(b, 'work') || a.sources.work.checked - b.sources.work.checked) > 0
  for (const m of all) {
    const d = data(m, 'work')
    if (!d?.orders) continue
    const key = d.queue ? `queue:${d.queue}` : `machine:${m.id}`
    if (!best.has(key) || newer(m, best.get(key))) best.set(key, m)
  }
  return [...best.values()].map((m) => ({ m, shared: !!data(m, 'work').queue }))
}
export const same = (p) => String(p || '').replace(/\\/g, '/').replace(/(.)\/+$/, '$1')
const windows = (m, p) => m.platform === 'win32' || /^[a-z]:/i.test(p || '')
/** One name for one folder: Windows does not tell capitals apart. */
const keyOf = (m, p) => windows(m, p) ? same(p).toLowerCase() : same(p)
/** The checkout a folder is in, on that computer: the innermost one. Without one, the folder itself. */
export function checkoutOf(m, cwd) {
  // Most Mac disks do not tell capitals apart either, but some do: there, they only decide between two that fit equally.
  const name = m.platform === 'darwin' ? (p) => same(p).toLowerCase() : (p) => keyOf(m, p), at = name(cwd)
  const as = (t) => same(cwd).startsWith(same(t)) // as written
  return (data(m, 'git')?.items || []).flatMap((r) => r.trees.map((t) => t.path)).filter((t) => at === name(t) || at.startsWith(`${name(t)}/`)).sort((x, y) => same(y).length - same(x).length || as(y) - as(x))[0] || cwd
}
/** Agents working now that may change files, by the checkout they work in: folder -> [{ source, agent, title, id }]. */
export function writers(m) {
  const out = new Map(), own = new Set((fresh(m, 'tasks') ? sessions(m, 'tasks') : []).map((t) => t.session).filter(Boolean))
  for (const source of AGENTS) for (const s of fresh(m, source) ? sessions(m, source) : []) {
    if (s.state !== 'working' || !s.cwd || (source === 'tasks' ? s.mode === 'read' : s.reads || own.has(s.id))) continue
    const path = checkoutOf(m, s.cwd), key = keyOf(m, path)
    if (!out.has(key)) out.set(key, { path, list: [] })
    out.get(key).list.push({ source, agent: s.agent, title: s.title, id: s.id })
  }
  return out
}
export const writersIn = (m, cwd) => writers(m).get(keyOf(m, checkoutOf(m, cwd)))?.list || []
const LOOP = 5 // the same step this many times in a row; healthy sessions were not seen to reach 3
/** Why an agent that counts as working may be stuck: [state, explanation], or null. */
export function stuck(m, s, now = Date.now()) {
  if (s.state !== 'working') return null
  if (s.repeats >= LOOP) return ['looping', `The same step ${s.repeats} times in a row`]
  const silent = now - new Date(s.at || now)
  return silent > (m.quietMs || 15 * 60000) ? ['quiet', `Nothing heard for ${ago(s.at, now)}. It may wait for your permission in its own window, run something long, or be stuck`] : null
}
/** Folders on a computer where a task may start, by project: { name, repo, folders: [{ path, label }] }. */
export function places(m) {
  const out = [], known = new Set(), busy = new Map()
  for (const s of AGENTS.flatMap((x) => sessions(m, x))) if (s.state === 'working') busy.set(s.cwd, (busy.get(s.cwd) || new Set()).add(s.session || s.id))
  const label = (path, t) => { known.add(path); return { path, label: [folder(path) + (t ? `, ${t.branch}` : ''), t?.changed ? count(t.changed, 'file changed', 'files changed') : '', busy.has(path) ? count(busy.get(path).size, 'agent working', 'agents working') : ''].filter(Boolean).join(' · ') } }
  for (const r of data(m, 'git')?.items || []) { const folders = r.trees.filter((t) => !t.error).map((t) => label(t.path, t)); if (folders.length) out.push({ name: r.name, repo: true, folders }) }
  const other = []
  for (const s of CHATS.flatMap((x) => sessions(m, x))) if (s.cwd && !known.has(s.cwd)) other.push(label(s.cwd))
  if (other.length) out.push({ name: 'Other folders agents work in', folders: other })
  return out
}
/** Every card: { key, col, type, machine, state, title, subs, at, off, held, alert }. off: from an old reading.
 * alert: { id, from }: worth telling the person; again when id changes. from: the sources it comes from. */
export function cards(all, now = Date.now()) {
  const out = []
  const add = (col, type, m, id, state, title, subs, at, more) => out.push({ key: `${type}|${m?.id || ''}|${id}`, col, type, machine: m?.name || null, state, title, subs: [subs].flat().filter(Boolean), at, off: false, ...more })
  const alert = (m, s, bad, source) => ({ id: bad?.[0] === 'looping' ? '' : String(s.at || ''), from: [`${m.id}|${source}`] })
  for (const m of all) {
    if (!m.online) add('needs', 'any', m, 'offline', 'offline', m.name, m.error || 'Not connected yet', m.lastSeen)
    for (const [k, v] of Object.entries(m.sources)) {
      const what = NAMES[k] || k
      if (v.error) add('needs', 'any', m, `error ${k}`, 'error', `Could not read ${what}`, v.error, v.checked)
      else if (m.online && !v.fresh) add('needs', 'any', m, `old ${k}`, 'no answer', `No recent answer for ${what}`, 'The cards show the last reading', v.checked)
      const p = v.data?.problems || []
      if (p.length) add('needs', 'any', m, `part ${k}`, 'incomplete', `Some ${what} could not be read`, [...p.slice(0, 3), p.length > 3 ? `and ${p.length - 3} more` : ''], null, { off: !fresh(m, k) })
    }
    const mine = new Set(sessions(m, 'tasks').map((t) => t.session).filter(Boolean)) // shown as tasks, not again as sessions
    for (const t of sessions(m, 'tasks')) {
      const bad = stuck(m, t, now), col = bad ? 'needs' : { working: 'work', done: 'done', stopped: 'done' }[t.state] || 'needs'
      const note = t.error || (t.now ? `Now: ${t.now}` : t.refused.length ? `Was not allowed to use: ${t.refused.join(', ')}` : '')
      add(col, 'session', m, `task ${t.id}`, bad?.[0] || t.state, t.title, [[t.agent, 'started here', folder(t.cwd)].join(' · '), bad?.[1], note, t.last], t.at, { off: !fresh(m, 'tasks'), alert: col === 'needs' ? alert(m, t, bad, 'tasks') : null, task: { ...t, machine: m.id } })
    }
    for (const src of CHATS) for (const s of sessions(m, src)) {
      if (mine.has(s.id)) continue
      const bad = stuck(m, s, now), col = bad ? 'needs' : { 'needs you': 'needs', stalled: 'needs', failed: 'needs', 'out of usage': 'needs', working: 'work', done: 'done' }[s.state] || 'idle'
      add(col, 'session', m, `${s.agent} ${s.id}`, bad?.[0] || s.state, s.title, [[s.agent, s.where, folder(s.cwd)].filter(Boolean).join(' · '), bad?.[1], s.now ? `Now: ${s.now}` : s.last], s.at,
        { off: !fresh(m, src), alert: col === 'needs' && s.state !== 'needs you' ? alert(m, s, bad, src) : null }) // a chat's question is already in front of its reader
    }
    for (const { path, list } of writers(m).values()) if (list.length > 1) {
      add('needs', 'session', m, `clash ${path}`, 'same folder', folder(path), [`${list.length} agents that may change files are working here. They can undo each other's work`, ...list.map((s) => `${s.agent}: ${s.title}`)], null,
        { off: !!m.sources.git && !fresh(m, 'git'), alert: { id: list.map((s) => s.id).sort().join(), from: [...list.map((s) => s.source), 'git'].map((s) => `${m.id}|${s}`) } })
    }
    const off = !fresh(m, 'git')
    for (const r of data(m, 'git')?.items || []) {
      if (r.error) add('needs', 'git', m, `repo ${r.id}`, 'error', r.name, r.error, null, { off })
      for (const x of r.trees) {
        if (x.error) { add('needs', 'git', m, `tree ${x.path}`, 'error', folder(x.path), x.error, null, { off }); continue }
        if (!x.changed && !x.ahead) continue
        const read = x.checked && now - x.checked > 120000 ? `Checked ${ago(x.checked, now)} ago` : ''
        add('git', 'git', m, `tree ${x.path}`, x.changed ? 'uncommitted' : 'unpushed', x.branch === '(detached)' ? folder(x.path) : /^(main|master)$/.test(x.branch) ? `${r.name} (${x.branch})` : x.branch,
          [[x.changed && count(x.changed, 'file changed', 'files changed'), x.ahead && count(x.ahead, 'commit not pushed', 'commits not pushed')].filter(Boolean).join(', '), [...new Set([r.name, folder(x.path)])].join(' · '), read], x.at, { off })
      }
      for (const b of r.branches) add('git', 'git', m, `branch ${r.id} ${b.branch}`, b.pushed ? 'not merged' : 'local only', /^(main|master)$/.test(b.branch) ? `${r.name} (${b.branch})` : b.branch, [b.subject, r.name], b.at, { off })
    }
    for (const b of data(m, 'work')?.blocked || []) add('needs', 'order', m, `blocked ${b.what}`, 'blocked', b.what, `${b.waiters.length} waiting: ${b.waiters.join(', ')}`, b.at, { kind: 'blocker', off: !fresh(m, 'work') })
  }
  for (const { m, shared } of orderSources(all)) for (const o of data(m, 'work').orders) {
    if (['shipped', 'done', 'wont-fix'].includes(o.status)) continue
    const col = { building: 'work', blocked: 'needs' }[o.status] || 'queue'
    add(col, 'order', shared ? null : m, `order ${data(m, 'work').queue || ''} ${o.id}`, o.status, o.id, [o.title, o.lane ? `Lane ${o.lane.toUpperCase()}` : ''], null, { kind: 'order', held: o.status === 'held', off: !fresh(m, 'work') })
  }
  return out
}
