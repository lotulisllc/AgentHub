// What is on the board, from what the computers said. No page here, so the tests can run it.
export const folder = (p) => String(p || '').split(/[\\/]/).filter(Boolean).pop() || ''
export const count = (n, one, many) => `${n} ${n === 1 ? one : many}`
export const ago = (t, now = Date.now()) => {
  if (!t) return ''
  const s = Math.max(0, (now - new Date(t)) / 1000)
  return s < 60 ? 'now' : s < 3600 ? `${Math.floor(s / 60)} min` : s < 86400 ? `${Math.floor(s / 3600)} h` : `${Math.floor(s / 86400)} d`
}
/** How long until `t`, in the same words. */
export const until = (t, now = Date.now()) => t - now < 60000 ? 'less than a minute' : ago(now - (t - now), now)
export const data = (m, s) => m.sources[s]?.data
export const fresh = (m, s) => !!(m.online && m.sources[s]?.fresh)
export const sessions = (m, s) => data(m, s)?.items || []
export const CHATS = ['claude', 'codex', 'mistral', 'others'], AGENTS = ['tasks', ...CHATS] // the sources that hold agents at work
export const NAMES = { tasks: 'tasks', claude: 'Claude sessions', codex: 'Codex sessions', mistral: 'Mistral sessions', others: 'AIs in a terminal', activity: 'what agents have running', git: 'git work', docs: 'documents', health: 'its health', usage: 'plan use', ai: 'its AIs', notes: 'project notes', team: 'teamwork', board: 'the message board', work: 'orders and lanes' }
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

const gb = (n) => `${n < 10 * 2 ** 30 ? (n / 2 ** 30).toFixed(1).replace(/\.0$/, '') : Math.round(n / 2 ** 30)} GB`
/** A computer's health: { meters: [[name, percent used, words]], facts, wrong }. wrong: what needs a look, in words. */
export function health(m, version) {
  const h = data(m, 'health'), facts = [], meters = [], wrong = []
  if (!h) return { meters, facts, wrong: m.online && m.reads?.length && !m.reads.includes('health') ? ['It has an older Swarm, which does not report health. Copy the folder to it again'] : [] }
  if (h.cpu != null) meters.push(['Processor', h.cpu, `${h.cpu}%`])
  if (h.memory) meters.push(['Memory', Math.round(h.memory.used / h.memory.total * 100), `${gb(h.memory.used)} of ${gb(h.memory.total)}`])
  if (h.disk) meters.push(['Disk', Math.round((1 - h.disk.free / h.disk.total) * 100), `${gb(h.disk.free)} free`])
  if (low(h.disk)) wrong.push(`The disk is nearly full: ${gb(h.disk.free)} free. Agents stop when it is`)
  if (h.memory && h.memory.used / h.memory.total >= 0.95) wrong.push('Its memory is nearly full')
  if (h.battery != null) { facts.push(`battery ${h.battery}%`); if (h.battery <= 10) wrong.push(`Its battery is at ${h.battery}%`) }
  if (version && h.hub && h.hub !== version) wrong.push(`It has Swarm ${h.hub}, this hub is ${version}. Update the folder there`)
  return { meters, facts: [h.system, count(h.cores, 'core', 'cores'), h.up ? `on for ${ago(h.up).replace('now', 'less than a minute')}` : '', ...facts].filter(Boolean), wrong }
}
/** What an agent last wrote about its plan on this computer: [{ agent, at, name, only, used, resets }]. A period that has
 * started again since has used: null, because nothing is known about the new one. */
export const limits = (m, now = Date.now()) => (data(m, 'usage')?.items || []).flatMap((u) => u.limits.map((l) => ({ ...l, agent: u.agent, at: l.at ?? u.at, used: l.resets && l.resets <= now ? null : Math.round(l.used) })))
/** The one of an agent's limits that is nearest to used up, or undefined. Those for one model only are left out. */
export const tightest = (m, agent, now) => limits(m, now).filter((l) => l.agent === agent && !l.only && l.used != null).sort((a, b) => b.used - a.used)[0]
const NEARLY = 90 // percent
/** The agent to suggest on a computer: none of `not` when it can be helped, and then one whose plan is not nearly used up. */
export const suggested = (m, not = [], now) => [...(m?.canStart || [])].map((a, i) => [a, not.includes(a) * 2 + ((tightest(m, a, now)?.used || 0) >= NEARLY), i]).sort((a, b) => a[1] - b[1] || a[2] - b[2])[0]?.[0]
const low = (d) => d && d.free < Math.min(5 * 2 ** 30, d.total * 0.05)
export const STATIONS = [['found', 'Found', 'On your network or in your SSH settings'], ['setup', 'Needs setup', 'Reached, or tried. Each card says what to do'], ['on', 'Connected', 'The hub sees their work now'], ['off', 'Disconnected', 'The hub\'s, but not live']]
/** The computers, for their own board: { key, col, id, name, state, machine | item }. `net` is what the hub found. */
export function stations(all, net) {
  const out = all.map((m) => ({ key: `computer|${m.id}`, col: m.online ? 'on' : 'off', id: m.id, name: m.name, state: m.online ? 'connected' : m.off ? 'switched off here' : m.error ? 'offline' : 'connecting', machine: m }))
  if (net && !all.some((m) => m.type === 'local')) out.unshift({ key: 'found|this', col: 'found', id: 'this', name: net.host, state: 'this computer', item: { id: 'this', name: net.host, host: '', kind: 'Computer', services: [], from: [], checking: false } })
  for (const i of net?.items || []) if (!i.machine && (i.kind === 'Computer' || i.problem || i.checking)) out.push({ key: `found|${i.id}`, col: i.problem ? 'setup' : 'found', id: i.id, name: i.name || i.address || i.host, state: i.checking ? 'checking' : i.problem ? 'needs setup' : i.services.includes('Remote login (SSH)') ? 'remote login is on' : i.from.length && i.from.every((f) => f === 'SSH settings') ? 'known, not seen now' : 'found', item: i })
  return out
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
  // A chat that handed out work in its own folder waits for it, and was told to leave the files alone.
  const waits = new Set((fresh(m, 'tasks') ? sessions(m, 'tasks') : []).filter((t) => t.from?.kind === 'asked' && t.state === 'working' && t.mode === 'edit').map((t) => `${t.from.id}|${keyOf(m, checkoutOf(m, t.cwd))}`))
  for (const source of AGENTS) for (const s of fresh(m, source) ? sessions(m, source) : []) {
    if (s.state !== 'working' || !s.cwd || (source === 'tasks' ? s.mode === 'read' : s.reads || own.has(s.id))) continue
    const path = checkoutOf(m, s.cwd), key = keyOf(m, path)
    if (source !== 'tasks' && waits.has(`${s.id}|${key}`)) continue
    if (!out.has(key)) out.set(key, { path, list: [] })
    out.get(key).list.push({ source, agent: s.agent, title: s.title, id: s.id })
  }
  return out
}
/** What a checkout holds that a reviewer could look at: { changed } files, or null when there is nothing. */
export function toReview(m, cwd) {
  const at = keyOf(m, checkoutOf(m, cwd))
  for (const r of data(m, 'git')?.items || []) for (const t of r.trees) if (!t.error && keyOf(m, t.path) === at) return t.changed || t.ahead || r.branches.some((b) => b.branch === t.branch) ? { changed: t.changed, path: t.path } : null
  return null
}
/** The agents seen in a checkout that may have changed it. */
export const workers = (m, cwd) => { const at = keyOf(m, checkoutOf(m, cwd)); return [...new Set(AGENTS.flatMap((x) => sessions(m, x)).filter((s) => s.cwd && s.mode !== 'read' && !s.reads && keyOf(m, checkoutOf(m, s.cwd)) === at).map((s) => s.agent))] }
export const writersIn = (m, cwd) => writers(m).get(keyOf(m, checkoutOf(m, cwd)))?.list || []
const LOOP = 5 // the same step this many times in a row; healthy sessions were not seen to reach 3
/** What an agent has running, as last seen: { kind, name, since, moved }, kind null when nothing runs. Or null when that is not known. */
export const running = (m, source, s) => s.state === 'working' && fresh(m, 'activity') ? data(m, 'activity').items.find((a) => a.source === source && a.id === s.id) || null : null
const named = (a) => a.name && a.name !== 'a command' ? ` (${a.name})` : ''
const VERB = { tests: 'Tests have run', build: 'A build has run', server: 'A server has run', command: 'A command has run' }, MIN = 60000
/** The same in words, once it has gone on for a minute. '' when there is nothing to say. */
export function runningText(a, now = Date.now()) {
  if (!a?.kind || now - a.since < MIN) return ''
  const still = now - a.moved
  return `${VERB[a.kind] || VERB.command} for ${ago(a.since, now)}${named(a)}${a.kind === 'server' ? '' : still < 2 * MIN ? a.kind === 'tests' ? ' and are getting on' : ' and is getting on' : `. Nothing has moved for ${ago(a.moved, now)}`}`
}
/** Why an agent that counts as working may be stuck: [state, explanation], or null. `a`: what it has running. */
export function stuck(m, s, now = Date.now(), a = null) {
  if (s.state !== 'working') return null
  if (s.repeats >= LOOP) return ['looping', `The same step ${s.repeats} times in a row`]
  const silent = now - new Date(s.at || now), quiet = m.quietMs || 15 * MIN, soon = Math.min(quiet, 10 * MIN)
  if (a?.kind && a.kind !== 'server') {
    // A command that uses the processor or writes something is work, however long the agent itself is silent.
    return silent > soon && now - a.moved > soon ? ['no progress', `${VERB[a.kind] || VERB.command} for ${ago(a.since, now)}${named(a)}, but for ${ago(a.moved, now)} it has hardly used the processor and written nothing that can be seen. It may be stuck, or wait for something outside this computer`] : null
  }
  if (a) return silent > quiet ? ['quiet', `Nothing heard for ${ago(s.at, now)}, and nothing it started is at work. It probably waits for your permission in its own window, or for an answer from its service`] : null
  return silent > quiet ? ['quiet', `Nothing heard for ${ago(s.at, now)}. It may wait for your permission in its own window, run something long, or be stuck`] : null
}
export const COMPACT = 5 // how often a session may be compacted, unless the person chose another number
const times = (n) => n === 1 ? 'once' : n === 2 ? 'twice' : `${n} times`
/** How worn a session is by being compacted: { n, over, most: when it is over, line }, or null when it never was. rule: { limit: a number, or 0 for none; on: { session id: { at, how } } }, for those the person let go on. */
export function worn(s, rule) {
  const n = s?.compacted || 0, { limit = COMPACT, on = {} } = rule || {}, let_ = Object.hasOwn(on, s?.id) ? on[s.id] : null, most = limit ? limit + (let_?.at || 0) : Infinity; if (!n) return null
  return { n, over: n >= most, most, line: `Compacted ${times(n)}${n >= most ? `, and your limit is ${limit}. It may have forgotten or mixed up details: go on in a fresh session` : let_?.how === 'fresh' ? '. It goes on in a fresh session' : n === most - 1 ? '. The next time reaches your limit' : ''}` }
}
const HOUR = 3600000 // an old chat that nobody uses is not worth a warning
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
 * alert: { id, from }: worth telling the person; again when id changes. from: the sources it comes from.
 * away: the same, but only worth it on a phone: a question in a chat, or (done: true) a task that is done. */
export function cards(all, now = Date.now(), queue = null, rule = null) {
  const out = []
  const add = (col, type, m, id, state, title, subs, at, more) => out.push({ key: `${type}|${m?.id || ''}|${id}`, col, type, machine: m?.name || null, state, title, subs: [subs].flat().filter(Boolean), at, off: false, ...more })
  const alert = (m, s, bad, source, w) => ({ id: bad?.[0] === 'looping' ? '' : bad?.[0] === 'compacted' ? String(w.most) : String(s.at || ''), from: [`${m.id}|${source}`] })
  for (const m of all) {
    if (m.off) continue // the person's own choice
    // Each computer warns for itself: whether two of them have the same account is not known.
    for (const l of limits(m, now)) if (l.used >= NEARLY) add('needs', 'any', m, `limit ${l.agent} ${l.name} ${l.only || ''}`, l.used >= 100 ? 'used up' : 'nearly used up', `${l.agent}: ${l.used}% of its ${l.name} used${l.only ? ` for ${l.only}` : ''}`, [l.resets ? `Starts again in ${until(l.resets, now)}` : '', `As ${l.agent} last wrote it down${l.at ? `, ${ago(l.at, now).replace(/^now$/, 'just now').replace(/(min|h|d)$/, '$1 ago')}` : ''}`], null, { agent: l.agent, off: !fresh(m, 'usage'), alert: { id: `${l.used >= 100}${l.resets || ''}`, from: [`${m.id}|usage`] } })
    if (low(data(m, 'health')?.disk)) add('needs', 'any', m, 'disk', 'disk full', m.name, health(m).wrong[0], null, { off: !fresh(m, 'health') })
    if (!m.online) add('needs', 'any', m, 'offline', 'offline', m.name, m.error || 'Not connected yet', m.lastSeen)
    for (const [k, v] of Object.entries(m.sources)) {
      const what = NAMES[k] || k
      if (v.error) add('needs', 'any', m, `error ${k}`, 'error', `Could not read ${what}`, v.error, v.checked)
      else if (m.online && !v.fresh) add('needs', 'any', m, `old ${k}`, 'no answer', `No recent answer for ${what}`, 'The cards show the last reading', v.checked)
      const p = v.data?.problems || []
      if (p.length) add('needs', 'any', m, `part ${k}`, 'incomplete', `Some ${what} could not be read`, [...p.slice(0, 3), p.length > 3 ? `and ${p.length - 3} more` : ''], null, { off: !fresh(m, k) })
    }
    const mine = new Set(sessions(m, 'tasks').map((t) => t.session).filter(Boolean)) // shown as tasks, not again as sessions
    const taken = new Map(), reviews = [], asked = new Map() // work that another agent went on with, and what reviewers were asked
    for (const t of sessions(m, 'tasks')) { if (t.from?.kind === 'review') reviews.push(t); if (t.from?.kind === 'asked') asked.set(t.from.id, [...(asked.get(t.from.id) || []), t]); const k = t.from?.kind === 'handoff' && `${t.from.source}|${t.from.id}`; if (k && !(taken.get(k)?.started > t.started)) taken.set(k, t) }
    /** Who took this work over after it stopped. When it goes on by itself again, it counts as its own again. */
    const next = (source, s) => { const t = taken.get(`${source}|${s.id}`); return t && s.state !== 'working' && t.started >= (Number(s.at) || 0) ? t : null }
    const wear = (source, s, used) => { const w = worn(s, rule); return w && { ...w, over: w.over && used, source, id: s.id } }
    for (const t of sessions(m, 'tasks')) {
      const to = next('tasks', t), runs = running(m, 'tasks', t), src = t.session && CHATS.find((k) => sessions(m, k).some((s) => s.id === t.session)), w = src ? wear(src, sessions(m, src).find((s) => s.id === t.session), t.state === 'working') : null, bad = stuck(m, t, now, runs) || (w?.over ? ['compacted', w.line] : null), col = to ? 'done' : bad ? 'needs' : { working: 'work', done: 'done', stopped: 'done' }[t.state] || 'needs'
      const note = t.error || (t.now ? `Now: ${t.now}` : t.refused.length ? `Was not allowed to use: ${t.refused.join(', ')}` : '')
      add(col, 'session', m, `task ${t.id}`, bad?.[0] || t.verdict || t.state, t.title, [[t.agent, t.from?.kind === 'handoff' ? `taken over from ${t.from.agent}` : t.from?.kind === 'review' ? 'review' : t.from?.kind === 'asked' ? `handed out by ${t.from.agent}` : 'started here', folder(t.cwd)].join(' · '), to && `Handed over to ${to.agent}`, bad?.[1] || runningText(runs, now), w && bad?.[1] !== w.line && w.line, note, t.verdict ? t.last.replace(/^\W*verdict\W+(ready|changes needed)\W*/i, '') : t.last], t.at, { off: !fresh(m, 'tasks'), worn: w, alert: col === 'needs' ? alert(m, t, bad, 'tasks', w) : null, away: t.state === 'done' && !to && t.from?.kind !== 'asked' ? { ...alert(m, t, null, 'tasks'), done: true, at: t.at } : null, task: { ...t, machine: m.id }, work: { machine: m.id, source: 'tasks', id: t.id, agent: t.agent, cwd: t.cwd, title: t.title, mode: t.mode, review: t.from?.kind === 'review' } })
    }
    for (const src of CHATS) for (const s of sessions(m, src)) {
      if (mine.has(s.id)) continue
      const to = next(src, s), runs = running(m, src, s), w = wear(src, s, !to && (['working', 'needs you'].includes(s.state) || now - s.at < HOUR)), bad = stuck(m, s, now, runs) || (w?.over && ['working', 'idle', 'done'].includes(s.state) ? ['compacted', w.line] : null), col = to ? 'done' : bad ? 'needs' : { 'needs you': 'needs', stalled: 'needs', failed: 'needs', 'out of usage': 'needs', working: 'work', done: 'done' }[s.state] || 'idle'
      add(col, 'session', m, `${s.agent} ${s.id}`, bad?.[0] || s.state, s.title, [[s.agent, s.where, folder(s.cwd)].filter(Boolean).join(' · '), to && `Handed over to ${to.agent}`, bad?.[1] || runningText(runs, now), ...(asked.get(s.id) || []).slice(0, 3).map((t) => `Handed to ${t.agent}: ${t.state}`), w && bad?.[1] !== w.line && w.line, s.now ? `Now: ${s.now}` : s.last], s.at,
        { off: !fresh(m, src), worn: w, alert: col === 'needs' && s.state !== 'needs you' ? alert(m, s, bad, src, w) : null, away: col === 'needs' && s.state === 'needs you' ? alert(m, s, null, src) : null, work: { machine: m.id, source: src, id: s.id, agent: s.agent, cwd: s.cwd, title: s.title } }) // a chat's question is already in front of its reader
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
          [[x.changed && count(x.changed, 'file changed', 'files changed'), x.ahead && count(x.ahead, 'commit not pushed', 'commits not pushed')].filter(Boolean).join(', '), [...new Set([r.name, folder(x.path)])].join(' · '), read,
            ...reviews.filter((t) => keyOf(m, t.from.id) === keyOf(m, x.path) && (t.verdict || t.state === 'working')).slice(0, 3).map((t) => t.verdict ? `${t.agent}'s review, ${ago(t.at, now).replace(/^now$/, 'just now').replace(/(min|h|d)$/, '$1 ago')}: ${t.verdict}` : `${t.agent} is reviewing this`)], x.at, { off, work: { machine: m.id, source: 'git', cwd: x.path, title: x.branch } })
      }
      for (const b of r.branches) add('git', 'git', m, `branch ${r.id} ${b.branch}`, b.pushed ? 'not merged' : 'local only', /^(main|master)$/.test(b.branch) ? `${r.name} (${b.branch})` : b.branch, [b.subject, r.name], b.at, { off })
    }
    for (const b of data(m, 'work')?.blocked || []) add('needs', 'order', m, `blocked ${b.what}`, 'blocked', b.what, `${b.waiters.length} waiting: ${b.waiters.join(', ')}`, b.at, { kind: 'blocker', off: !fresh(m, 'work') })
  }
  if (queue?.error) add('needs', 'any', null, 'queue', 'error', queue.elsewhere ? 'The queue is with another hub' : 'The queue has stopped', queue.error, null)
  for (const e of queue?.items || []) {
    const m = all.find((x) => x.id === e.machine), held = e.state === 'held'
    add(held ? 'needs' : 'queue', 'session', m, `queue ${e.id}`, e.state, e.title, [[e.agent, m ? '' : 'any computer', m ? folder(e.cwd) : e.project].filter(Boolean).join(' · '), e.why], held ? e.at : null, { wait: e, alert: held ? { id: e.why.replace(/\d+/g, ''), from: e.machine ? [`${e.machine}|tasks`] : [] } : null })
  }
  for (const { m, shared } of orderSources(all)) for (const o of data(m, 'work').orders) {
    if (['shipped', 'done', 'wont-fix'].includes(o.status)) continue
    const col = { building: 'work', blocked: 'needs' }[o.status] || 'queue'
    add(col, 'order', shared ? null : m, `order ${data(m, 'work').queue || ''} ${o.id}`, o.status, o.id, [o.title, o.lane ? `Lane ${o.lane.toUpperCase()}` : ''], null, { kind: 'order', held: o.status === 'held', off: !fresh(m, 'work') })
  }
  return out
}
