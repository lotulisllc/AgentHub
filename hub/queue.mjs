// Work that waits its turn. The hub starts each task by itself once there is room for it and nothing is in its way.
// No task starts twice: where it goes is written down before a computer is asked, under an id for that one attempt. Unless the
// computer says yes, it is asked whether that id began. If not, it rules the id out for good, and only then is there a next attempt.
import { randomUUID } from 'node:crypto'
import { existsSync, linkSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { processStarts } from '../collector/util.mjs'
import { AGENTS, checkoutOf, data, folder, fresh, limits, sessions, until, writersIn } from './cards.mjs'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, MOST = 100, KEEP = 200, AGAIN = 60000, LOW = 90 // percent of a plan
const text = (v) => typeof v === 'string', maybe = (v) => v == null || text(v), num = (v) => Number.isFinite(v), flag = (v) => v == null || typeof v === 'boolean'
const isId = (v) => text(v) && ID.test(v)
const okItem = (e) => !!e && isId(e.id) && (e.task == null || isId(e.task)) && text(e.agent) && (e.mode === 'read' || e.mode === 'edit') && text(e.prompt) && !!e.prompt.trim() && [e.machine, e.cwd, e.same, e.after].every(maybe) && text(e.project) && num(e.at) && !!(e.machine ? e.cwd : e.same) && (e.tried == null || (text(e.tried.machine) && text(e.tried.cwd) && isId(e.task)))
const okBegun = (b) => !!b && text(b.id) && text(b.task) && [b.machine, b.agent, b.title].every(text) && num(b.at) && [b.state, b.error].every(maybe) && (b.ended == null || num(b.ended)) && flag(b.other), okHold = (h) => !!h && [h.machine, h.agent, h.task].every(text) && maybe(h.error) && num(h.at) && flag(h.used) && (h.resets == null || num(h.resets))
const title = (s) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > 80 ? `${t.slice(0, 79)}…` : t }
const BAD = ['failed', 'out of usage'], END = ['done', 'stopped', ...BAD, 'gone']
const ELSEWHERE = 'Another hub on this computer works from this queue already, so this one starts nothing from it'
/** Lets one hub at a time work from a queue file: two would start the same task twice. A file beside it names the one that has it, and that one keeps it as long as it lives. */
function claim(file) {
  const lock = `${file}.hub`, me = JSON.stringify({ pid: process.pid, start: Math.round(Date.now() - process.uptime() * 1000), id: randomUUID() }); let last = '', still = 0, gone = '', guarded = 0
  const read = () => { try { return readFileSync(lock, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw e } }
  /** Whether the hub that has it is no more. Its number may be another program's by now: then that one began later. */
  function left(is) {
    if (is === gone) return true
    still = is === last ? still + 1 : 0; last = is
    let o = null; try { o = JSON.parse(is) } catch { /* damaged, for one when the power went */ }
    if (!Number.isInteger(o?.pid) || o.pid < 1 || !Number.isFinite(o.start)) return still > 20
    try { process.kill(o.pid, 0) } catch (e) { if (e.code === 'ESRCH') return true }
    if (still % 20 === 0) processStarts([o.pid], true).then((at) => { if (at.get(o.pid) > o.start + 60000) gone = is }, () => {})
    return false
  }
  return {
    mine() {
      const now = read(); if (now === me) return true
      if (now !== null && !left(now)) return false
      mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); const own = `${lock}.${randomUUID()}`, guard = `${lock}.taking`
      if (now !== null) { // one at a time clears away what an ended hub left, and looked again just before: so never what a living one has
        try { writeFileSync(guard, '', { flag: 'wx', mode: 0o600 }) } catch (e) { if (e.code !== 'EEXIST') throw e; guarded += 1; if (guarded > 20) throw new Error(`Taking it over was cut off once. Delete ${guard} to go on`); return false }
        try { guarded = 0; if (read() !== now) return false; rmSync(lock, { force: true }) } finally { rmSync(guard, { force: true }) }
      }
      try { writeFileSync(own, me, { flag: 'wx', mode: 0o600 }); linkSync(own, lock); return true } catch (e) { if (e.code === 'EEXIST') return false; throw e } finally { rmSync(own, { force: true }) } // whole from the first moment, and only when there is none
    },
    leave() { try { if (read() === me) rmSync(lock, { force: true }) } catch { /* the next one sees that this hub has gone */ } },
  }
}
/** The folder of a project on a computer that a task for "any computer" gets: its first checkout. */
const folderOf = (m, same) => (data(m, 'git')?.items || []).find((r) => r.same === same)?.trees.find((t) => !t.error)?.path

/**
 * all(): the computers as they stand. ask(machine id, request): asks one of them something; its answer is { error, found }, where found
 * says how a task stands that began, or false ("forget"). changed(): called when what view() gives is another.
 */
export function workQueue({ file = null, begin = null, all, ask, changed = () => {}, now: clock = Date.now }) {
  let q = { paused: false, items: [], begun: [], holds: [], ids: [] }, broken = null, shown = ''
  const own = file && !begin ? claim(file) : null; let have = false
  function load() {
    try {
      const o = JSON.parse(readFileSync(file, 'utf8')); if (!o || ![[o.items, okItem], [o.begun, okBegun], [o.holds, okHold]].every(([l, ok]) => Array.isArray(l) && l.every(ok)) || !flag(o.paused) || !(o.ids == null || (Array.isArray(o.ids) && o.ids.every(isId))) || new Set(o.items.map((e) => e.id)).size < o.items.length) throw new Error('it is not in the expected form')
      q = { paused: o.paused === true, items: o.items, begun: o.begun, holds: o.holds, ids: o.ids || [] }
    } catch (e) { if (e.code !== 'ENOENT') broken = `The queue could not be read, so nothing starts from it. Put ${file} right or delete it, then restart the hub: ${e.message}` }
  }
  /** Whether this hub may work from the queue now. It is looked at before every start and whenever something is written. */
  function mine(use = false) {
    if (!own) return true
    if (!use && !have && !existsSync(file)) { if (broken === ELSEWHERE) broken = null; return true } // there is none yet, and none is made before it is needed
    let is, why = ELSEWHERE; try { is = own.mine() } catch (e) { why = `The queue cannot be used, so nothing starts from it. ${e.message}`; is = false }
    if (is && !have) { have = true; broken = null; load() } else if (!is && broken !== why) { have = false; broken = why; q = { paused: false, items: [], begun: [], holds: [], ids: [] } }
    return is
  }
  if (begin) q = { ...q, ...begin }; else mine()
  const told = new Set(), looked = new Map() // tasks whose computer said how they stand; task -> when to ask again
  const refused = new Map(), flying = new Map() // task -> why it was refused lately; computer -> the task that is being started there
  const machine = (id) => all().find((m) => m.id === id), named = (id) => machine(id)?.name || id
  function save() {
    if (!file) return
    if (!mine(true) || broken) throw new Error(broken || ELSEWHERE)
    writeFileSync(`${file}.new`, JSON.stringify(q), { mode: 0o600 }); renameSync(`${file}.new`, file)
  }
  const usable = () => { mine(true); if (broken) throw new Error(broken) }, known = (id) => { usable(); const e = q.items.find((x) => x.id === id); if (!e) throw new Error('That is not in the queue any more'); return e }
  const seen = (id) => { for (const m of all()) { const t = sessions(m, 'tasks').find((x) => x.id === id); if (t) return { m, t } } return null }

  const plan = (m, agent) => (data(m, 'usage')?.items || []).filter((u) => u.agent === agent).flatMap((u) => u.limits.filter((l) => !l.only).map((l) => ({ ...l, at: l.at ?? u.at })))
  /** Writes down how one task stands, and holds its AI when it went wrong. Gives whether that is new. */
  function note(b, t, m) {
    if (t.state === b.state && t.at === b.ended) return false
    q.holds = q.holds.filter((h) => h.task !== b.task) // it was answered, for one
    if (BAD.includes(t.state) && !b.other) { const used = t.state === 'out of usage', top = used && m ? plan(m, b.agent).filter((l) => l.resets > t.at).sort((x, y) => y.used - x.used)[0] : null; q.holds = [...q.holds, { machine: b.machine, agent: b.agent, task: b.task, error: t.error, at: Number(t.at) || clock(), used, resets: top?.resets || null }] }
    const is = t.state !== b.state || BAD.includes(t.state); Object.assign(b, { state: t.state, ended: t.at, error: t.error }); return is
  }
  /** One that began and left the board before it was seen to end: a board forgets, and the hub may have been off. Its computer still knows. */
  const lost = (b) => { if (END.includes(b.state) || clock() - b.at <= AGAIN || seen(b.task)) return false; const m = machine(b.machine); return !!(m?.online && fresh(m, 'tasks')) }
  async function lookUp(b) {
    looked.set(b.task, clock() + AGAIN); const m = machine(b.machine), r = m.room == null ? { found: false } : await ask(b.machine, { do: 'forget', id: b.task }).catch((e) => ({ error: e.message }))
    if (r.error || !(r.found === false || r.found?.state) || !q.begun.includes(b)) return
    looked.set(b.task, clock() + 60 * AGAIN); told.add(b.task); if (note(b, r.found || { state: 'gone', at: clock(), error: null }, m)) save(); refresh()
  }
  /** Writes down how the tasks fare that came from here, or that others wait for: a board forgets what is done after a day. After one went wrong, the next would most likely go wrong too: its AI is held there. */
  function look() {
    let is = false
    for (const b of q.begun) { const s = seen(b.task); if (s && fresh(s.m, 'tasks') && note(b, s.t, s.m)) is = true }
    // A plan that has started again is no reason to hold anything: its time has come, or the agent has written down since that much is left.
    const free = q.holds.filter((h) => { if (!h.used) return false; const m = machine(h.machine), l = m ? plan(m, h.agent) : []; return (h.resets && h.resets <= clock()) || (l.length > 0 && l.every((x) => x.at > h.at && x.used < LOW)) })
    if (free.length) { q.holds = q.holds.filter((h) => !free.includes(h)); is = true }
    if (is) save()
  }
  /** Whether what a task waits for is done: null, or [state, why]. */
  function before(e) {
    if (!e.after) return null
    const first = q.items.find((x) => x.id === e.after); if (first) return ['queued', `Waits for "${title(first.prompt)}", which is in the queue too`]
    const b = q.begun.find((x) => x.id === e.after); if (!b) return ['held', 'What it waited for is not known any more. Start it now, or take it out']
    const on = machine(b.machine); if (on?.online && !fresh(on, 'tasks')) return ['queued', `Waits for "${b.title}". ${on.name} is still being read`]
    if (b.state === 'done') return null // seen to be done once: its computer may be off by now
    if (!on || b.state === 'gone') return ['held', `"${b.title}" came first, and is not on the board any more. Start this now, or take it out`]
    if (!b.state || b.state === 'working') return ['queued', `Waits until "${b.title}" is done${on.online ? '' : `. ${named(b.machine)} is offline`}`]
    return ['held', b.state === 'needs you' ? `Waits for "${b.title}", which needs you` : `"${b.title}" came first, and is not done: ${b.state}`]
  }
  /** Why it is not known now who works on a computer: a reading is missing, old, or not whole. Null when it is known. */
  function unread(m, cwd) {
    const need = [...AGENTS, 'git'].filter((s) => !m.reads?.length || m.reads.includes(s)); if (need.some((s) => !fresh(m, s))) return { why: `${m.name} is still being read` }
    const git = data(m, 'git'), at = checkoutOf(m, cwd), known = !git || git.items.some((r) => r.trees.some((t) => t.path === at)) // which folders are one checkout
    const p = AGENTS.flatMap((s) => data(m, s)?.problems || [])[0] || (known ? null : git.problems?.[0] || git.items.find((r) => r.error && !r.trees.length)?.error); return p ? { why: `Not everything on ${m.name} could be read, so somebody may be changing files in that folder without it being seen: ${title(p)}`, held: true } : null
  }
  /** Whether a task may start on a computer now: { cwd } or { why, held }. */
  function may(e, m, cwd) {
    const no = (why, held = false) => ({ why, held })
    if (m.off) return no(`${m.name} is disconnected here`, true)
    if (!m.online) return no(`${m.name} is offline`)
    if (!fresh(m, 'tasks')) return no(`${m.name} is still being read`)
    if (!e.machine && !fresh(m, 'git')) return no(`${m.name} is still being read`) // its folder may be another project's by now
    if (!m.canStart) return no(`Starting tasks is off on ${m.name}`, true)
    if (!m.canStart.includes(e.agent)) return no(`${e.agent} is not ready on ${m.name}`, true)
    if (m.room == null) return no(`${m.name} has an older Agent Hub, which cannot take work from the queue. Update the folder there`, true)
    const last = q.holds.find((h) => h.machine === m.id && h.agent === e.agent); if (last) return { ...no(`The last one from the queue for ${e.agent} on ${m.name} went wrong${last.error ? `: ${last.error}` : ''}. Put that right, then let ${e.agent} go on`, true), broke: true }
    if (q.begun.some((b) => b.machine === m.id && b.agent === e.agent && !b.other && !told.has(b.task) && lost(b))) return no(`${m.name} is asked how the last one ended`)
    const full = limits(m, clock()).find((l) => l.agent === e.agent && !l.only && l.used >= 100); if (full) return no(`${e.agent}'s plan is used up on ${m.name}${full.resets ? `. It starts again in ${until(full.resets, clock())}` : ''}`)
    const no2 = refused.get(e.id); if (no2 && no2.machine === m.id && clock() - no2.at < AGAIN * (no2.soon ? 1 : Math.min(60, 2 ** (no2.n - 1 || 0)))) return no(no2.why, !no2.soon)
    const most = m.room, n = sessions(m, 'tasks').filter((t) => t.state === 'working').length; if (n >= most) return no(`${n} tasks are running on ${m.name}, as many as it takes`)
    if (flying.has(m.id)) return no(`Another one is just starting on ${m.name}`)
    if (e.mode === 'edit') {
      const un = unread(m, cwd); if (un) return no(un.why, un.held)
      const busy = writersIn(m, cwd); if (busy.length) return no(`${busy.map((s) => `${s.agent} ("${title(s.title)}")`).join(' and ')} may be changing files in ${folder(cwd)} now`)
    }
    return { cwd, n, cpu: data(m, 'health')?.cpu ?? 50 }
  }
  /** Where a task may go: [{ m, cwd }]. */
  function places(e) {
    if (e.machine) { const m = machine(e.machine); return m ? [{ m, cwd: e.cwd }] : [] }
    return all().filter((m) => !m.off).flatMap((m) => { const cwd = folderOf(m, e.same); return cwd ? [{ m, cwd }] : [] })
  }
  /** How a task stands: { state: queued | held | starting, why, go }. */
  function stand(e) {
    if (e.tried) { const m = machine(e.tried.machine), up = m?.online && m.sources.tasks; return { state: 'starting', why: up ? `On ${m.name}${refused.has(e.id) ? `. No clear answer yet: ${refused.get(e.id).why}` : ''}` : `It may have begun on ${named(e.tried.machine)}, which cannot be asked now`, settle: up && !flying.has(m.id) && clock() - (refused.get(e.id)?.at || 0) > 5000 } }
    const first = before(e); if (first) return { state: first[0], why: first[1] }
    if (q.paused) return { state: 'queued', why: 'The queue is paused' }
    const list = places(e).map(({ m, cwd }) => ({ m, ...may(e, m, cwd) })), can = list.filter((x) => x.cwd).sort((a, b) => a.n - b.n || a.cpu - b.cpu)
    if (can.length) return { state: 'queued', why: 'It starts in a moment', go: can[0] }
    const soon = list.find((x) => !x.held) || list[0]
    return soon ? { state: soon.held ? 'held' : 'queued', why: soon.why, broke: soon.broke ? soon.m.id : null } : { state: e.machine ? 'held' : 'queued', why: e.machine ? 'Its computer is no longer one of the hub\'s' : `No connected computer has ${e.project} now` }
  }
  const begun = (e, t, at = clock()) => {
    const b = { id: e.id, task: e.task, machine: e.tried.machine, agent: e.agent, title: title(e.prompt), at, state: null }; q.items = q.items.filter((x) => x !== e); refused.delete(e.id)
    q.begun = [...q.begun, b].filter((b, i, l) => i >= l.length - KEEP || !END.includes(b.state) || q.items.some((x) => x.after === b.id)); if (t) note(b, t, machine(b.machine)); save()
  }
  /** Lets go of a computer once its board counts the task that began there. */
  function land(id, e) { const till = clock() + 10000, free = () => { if (flying.get(id) !== e.id) return; if (q.items.includes(e) || seen(e.task) || clock() > till) { flying.delete(id); refresh() } else setTimeout(free, 200).unref() }; free() }
  /** Finds out whether an attempt began, and rules it out for good when not. Gives why there is no task, or null when there is one. */
  async function settle(e, why = 'It was not started. It is tried again') {
    const { machine: id } = e.tried, r = await ask(id, { do: 'forget', id: e.task })
    if (r.error || !(r.found === false || r.found?.state)) { refused.set(e.id, { why: r.error || 'it gave no answer', at: clock(), machine: id }); return `It is not known yet whether it began. ${r.error || ''}`.trim() }
    if (r.found) { begun(e, r.found); return null }
    delete e.tried; e.task = null; refused.set(e.id, { why, at: clock(), machine: id, n: (refused.get(e.id)?.n || 0) + 1, // what it goes on refusing is asked less and less often
      soon: /already running on this computer|changing files in that folder|is changing tasks|It was not started/.test(why) }); save(); return why
  }
  async function hold(id, e, f) { flying.set(id, e.id); try { return await f() } catch (x) { refused.set(e.id, { why: String(x.message || x).slice(0, 240), at: clock(), machine: id }); return refused.get(e.id).why } finally { land(id, e) } }
  /** Starts one, and gives what went wrong, or null. */
  const go = (e, { m, cwd }, anyway) => hold(m.id, e, async () => {
    const was = { tried: e.tried, task: e.task }; Object.assign(e, { tried: { machine: m.id, cwd }, task: randomUUID() }); try { save() } catch (x) { Object.assign(e, was); throw x } // nothing was asked yet
    refresh(); const r = await ask(m.id, { do: 'start', id: e.task, agent: e.agent, cwd, mode: e.mode, prompt: e.prompt, anyway })
    if (r.error) return settle(e, r.error)
    begun(e); return null
  })
  const view = () => ({ paused: q.paused, error: broken, elsewhere: broken === ELSEWHERE, items: q.items.map((e) => { const { state, why, broke: b } = stand(e); return { id: e.id, agent: e.agent, mode: e.mode, title: title(e.prompt), prompt: e.prompt.slice(0, 2000), machine: e.tried?.machine || e.machine, cwd: e.tried?.cwd || e.cwd, project: e.project, after: e.after, at: e.at, state, why, broke: b || null } }) })
  function refresh() { const v = JSON.stringify(view()); if (v !== shown) { shown = v; changed() } }
  function tick() {
    if (!mine() || broken) return refresh()
    look(); for (const b of q.begun) if (lost(b) && (looked.get(b.task) || 0) <= clock()) lookUp(b).catch((e) => console.error(`The queue: ${e.message}`))
    for (const e of [...q.items]) { const { go: to, settle: ask } = stand(e); if (ask) hold(e.tried.machine, e, () => settle(e)); else if (to && !flying.has(to.m.id)) go(e, to) }
    refresh()
  }
  return {
    view, tick,
    /** Leaves the queue to the next hub. */
    close: () => own?.leave(),
    add({ id, agent, machine: on, cwd, same, project, mode, prompt, after }) {
      usable()
      if (!isId(id)) throw new Error('The task has no proper id')
      if (q.ids.includes(id) || q.items.some((x) => x.id === id) || q.begun.some((x) => x.id === id)) throw new Error('That task was put in the queue already')
      if (q.items.length >= MOST) throw new Error(`The queue holds ${MOST} tasks at most`)
      if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Write what should be done first')
      if (prompt.length > 50000) throw new Error('That text is too long')
      if (mode !== 'read' && mode !== 'edit') throw new Error('Choose what the agent may do')
      if (!agent) throw new Error('Choose an agent')
      const e = { id, at: clock(), agent, mode, prompt, machine: null, cwd: null, same: null, project: '', after: null, task: null, tried: null }
      if (on) { const m = machine(on); if (!m) throw new Error('The hub does not have that computer'); if (!cwd) throw new Error('Choose a folder'); Object.assign(e, { machine: on, cwd, project: folder(cwd) }) } else {
        const there = same && all().find((m) => folderOf(m, same)); if (!there) throw new Error('No connected computer has that project'); Object.assign(e, { same, project: data(there, 'git').items.find((r) => r.same === same).name })
      }
      if (after) {
        const b = q.begun.find((x) => x.id === after || x.task === after); if (b) after = b.id; else if (!q.items.some((x) => x.id === after)) {
          const s = seen(after); if (!s) throw new Error('What it should wait for is not on the board any more')
          q.begun = [...q.begun, { id: after, task: after, machine: s.m.id, agent: s.t.agent, title: s.t.title, at: s.t.started || clock(), state: s.t.state, ended: s.t.at, error: s.t.error, other: true }] // not from here, so its failure holds up only what waits for it
        }
        e.after = after
      }
      const ids = q.ids; q.items = [...q.items, e]; q.ids = [...ids, id].slice(-10000); try { save() } catch (x) { q.items = q.items.filter((y) => y !== e); q.ids = ids; throw x } tick()
    },
    /** Starts one now: what it waits for, a pause and an earlier failure do not count. What the computer itself refuses is thrown. */
    async now({ id, anyway }) {
      const e = known(id); if (e.tried) throw new Error('It is starting already')
      const list = places(e).filter(({ m }) => m.online && fresh(m, 'tasks') && (e.machine || fresh(m, 'git'))); if (!list.length) throw new Error('No computer that can take it is connected now')
      const count = (m) => sessions(m, 'tasks').filter((t) => t.state === 'working').length, to = list.filter(({ m }) => m.room != null && m.canStart?.includes(e.agent) && !flying.has(m.id)).sort((a, b) => count(a.m) - count(b.m))[0]
      if (!to) throw new Error(list.some(({ m }) => flying.has(m.id)) ? 'Another one is just starting there. Try again in a moment' : `${e.agent} cannot be started there now`)
      const un = e.mode === 'edit' && anyway !== 'yes' ? unread(to.m, to.cwd) : null; if (un) throw new Error(un.why)
      const busy = e.mode === 'edit' && anyway !== 'yes' ? writersIn(to.m, to.cwd) : []; if (busy.length) throw new Error(`${busy.map((s) => `${s.agent} ("${title(s.title)}")`).join(' and ')} may be changing files in that folder now. Two at once can undo each other's work`)
      const error = await go(e, to, anyway === 'yes' ? 'yes' : undefined); refresh(); if (error) throw new Error(error)
    },
    first({ id }) { const e = known(id); q.items = [e, ...q.items.filter((x) => x !== e)]; save(); tick() },
    drop({ id }) {
      const e = known(id); if (e.tried && flying.has(e.tried.machine)) throw new Error('It is starting now. Stop it on the board')
      if (e.tried) begun(e, null, clock() - AGAIN - 1) // it may have begun all the same: its computer is asked, and its failure counts
      else { q.items = q.items.filter((x) => x !== e); refused.delete(id); save() } refresh()
    },
    pause(on) { usable(); q.paused = on; save(); tick() },
    /** Lets an AI go on after a task of it went wrong. Without one: all of them, and the queue too when it was paused. */
    goOn({ machine: on, agent } = {}) { usable(); q.holds = q.holds.filter((h) => agent && !(h.machine === on && h.agent === agent)); if (!agent) q.paused = false; for (const e of q.items) if (!e.tried && (!agent || e.agent === agent)) refused.delete(e.id); save(); tick() },
  }
}
