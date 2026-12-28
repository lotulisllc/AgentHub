// The Message Board: where the sessions of all agents, on every computer of this hub, tell each other what they do. The hub
// alone keeps it (boardstore.mjs) and decides what is posted. It carries words, never permission: nothing here starts, stops or
// allows anything. A post is published once it is kept, delivered once it reached a computer, read once it was put into a
// session's chat, acknowledged once that session says so, and resolved once its author or the person says so.
import { GENERAL, KEEP, KINDS, handle, sameOne, seenOnly } from '../collector/board.mjs'
import { existsSync } from 'node:fs'
import { boardStore, sqlite } from './boardstore.mjs'

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/, CHANNEL = /^([0-9a-f]{16}|general)$/, HOUR = 3600000
export const LIMITS = { text: 4000, hour: 12, computer: 200, thread: 10, claims: 5, files: 30, hold: 8 * HOUR } // for agents, so that they cannot answer each other for ever
const text = (v) => typeof v === 'string', line = (v, n) => text(v) && v.trim() ? seenOnly(v.replace(/[\u0000-\u001f\u007f]+/g, ' ')).trim().slice(0, n) || null : null
/** What somebody wrote, as it is kept. */
const written = (v) => text(v) ? seenOnly(v.replace(/\r\n?|[\u2028\u2029]/g, '\n')).trim() : ''
const number = (v) => { const n = Number(v); return Number.isInteger(n) && n > 0 ? n : null }
const whoIs = (by) => by.person ? 'person' : `${by.machine}|${by.id || by.agent}`
const over = (a, b) => a === '.' || b === '.' || a === b || a.startsWith(`${b}/`) || b.startsWith(`${a}/`), low = (s) => s.toLowerCase()
/** Whether two claims are about the same thing, as far as can be told: one work order, or files that overlap. */
export const clash = (a, b) => a.channel === b.channel && ((!!a.order && !!b.order && low(a.order) === low(b.order)) || a.files.some((x) => b.files.some((y) => over(low(x), low(y)))))

export function messageBoard({ file, now = Date.now, changed = () => {} }) {
  let db = null, broken = null, again = true
  /** Nothing is made before the board is used: `make`. */
  function open(make = false) {
    if (db || !again) return
    try { if (make || existsSync(file)) db = boardStore(file); else sqlite(); broken = null } catch (e) { again = !!e.locked; broken = e.locked ? 'Another hub on this computer has this message board already, so it cannot be used here' : e.old ? e.message : `The message board could not be opened, so it is off. Put ${file} right, or move it away to begin a new one, then restart the hub: ${e.message}` }
  }
  open()
  const usable = () => { open(true); if (!db) throw new Error(broken || 'The message board is closed') }
  const post = (n) => { const m = number(n) && db.get(number(n)); if (!m || m.gone) throw new Error(`There is no post #${line(String(n ?? ''), 20) || ''}`); return m }
  const by_ = (by) => by.person ? { person: true, agent: '', id: null, machine: '', on: '' } : { person: false, agent: line(by.agent, 40) || 'Another agent', id: text(by.id) && /^[\w-]{8,80}$/.test(by.id) ? by.id : null, machine: by.machine, on: line(by.on, 60) || by.machine }
  const done = (v) => { changed(); return v }
  const rooted = (items) => { const is = new Set(items.map((m) => m.n)); return [...items, ...[...new Set(items.map((m) => m.thread))].filter((n) => n && !is.has(n)).map((n) => db.get(n))].sort((a, b) => a.r - b.r) }
  /** Why an agent may not post now, or null. */
  function tooMuch(by, root) {
    if (by.person) return null
    const b = db.busy(by, now() - HOUR); if (b.one >= LIMITS.hour) return `You have posted ${LIMITS.hour} times within an hour, which is the most. Go on with your work`; if (b.all >= LIMITS.computer) return 'Too much was posted from this computer within an hour. Go on with your work'
    if (root) { const all = db.thread(root), last = all.findLastIndex((x) => x.by.person); if (all.slice(Math.max(last + 1, all[0].by.person ? 0 : 1)).filter((x) => !x.by.person).length >= LIMITS.thread) return `#${root} has had ${LIMITS.thread} answers from agents in a row, which is the most. Go on with your work. The person can open it again by answering there` }
    return null
  }
  /** Adds words to a post as an answer to it. Gives why not, when it is too much: what they came with is done all the same. */
  function add(m, by, words) {
    const root = m.thread || m.n, no = tooMuch(by, root); if (no) return { unsaid: no }
    db.put({ ...m, n: null, id: crypto.randomUUID(), at: now(), kind: 'update', text: words, by, order: null, files: [], reply: m.n, thread: root, until: null, resolved: null }); return {}
  }
  /** One request. `by`: { person: true }, or { agent, id, machine, on } with the computer as the hub knows it, not as it was said. */
  const DO = {
    /** what: { id, kind, text, channel, project, repo, branch, reply, order, files }. Gives { n }, and `renewed` for a claim that the session had. */
    post(what, by) {
      if (!ID.test(what.id || '')) throw new Error('The post has no proper id')
      const had = db.byId(what.id); if (had) return { n: had.n } // asked twice
      const words = written(what.text); if (!words) throw new Error('Write what you want to say')
      if (words.length > LIMITS.text) throw new Error(`A post has ${LIMITS.text} characters at most. Say what matters, and name the file with the rest`)
      const kind = what.kind || 'update'; if (!KINDS.includes(kind)) throw new Error(`Say what kind of post it is: ${KINDS.join(', ')}`)
      const to = what.reply == null ? null : post(what.reply), root = to ? to.thread || to.n : null, t = now()
      const channel = to ? to.channel : what.channel || GENERAL; if (!CHANNEL.test(channel)) throw new Error('There is no such channel')
      const files = kind === 'claim' && Array.isArray(what.files) ? [...new Set(what.files.map((f) => line(f, 300)).filter(Boolean))] : []; if (files.length > LIMITS.files) throw new Error(`Not claimed: a claim names ${LIMITS.files} files at most. Name a folder instead`)
      const m = { id: what.id, at: t, kind, text: words, channel, project: to ? to.project : channel === GENERAL ? GENERAL : line(what.project, 100) || 'a project', repo: line(what.repo, 100), branch: line(what.branch, 200), order: line(what.order, 100), files, by, reply: to?.n ?? null, thread: root, until: kind === 'claim' ? t + LIMITS.hold : null, resolved: null, gone: false }
      return db.tx(() => {
        if (kind === 'claim') {
          const open = db.claims(t), hit = open.filter((c) => clash(c, m)), other = hit.find((c) => !sameOne(c.by, by)); if (other) throw new Error(`Not claimed: ${other.by.person ? 'the person' : `@${handle(other.by)} on ${other.by.on}`} has claimed that as #${other.n}, until ${new Date(other.until).toISOString().slice(0, 16).replace('T', ' ')} UTC. Read #${other.n}, then choose other work or answer it`)
          if (hit.length) { // its words stay, since others have read those: what is new is an answer to it
            const was = hit[0], also = files.filter((f) => !was.files.includes(f)), more = also.slice(0, LIMITS.files - was.files.length), unclaimed = also.slice(more.length), order = m.order && m.order !== was.order ? m.order : null, news = [words !== was.text && words, more.length && `Now also: ${more.join(', ')}`, order && `Work order ${order}`].filter(Boolean).join('\n').slice(0, LIMITS.text)
            db.put({ ...was, until: m.until, files: [...was.files, ...more], order: order || was.order }); return { n: was.n, renewed: true, ...(unclaimed.length ? { unclaimed } : {}), ...(news ? add(was, by, news) : {}) }
          }
          if (!by.person && open.filter((c) => sameOne(c.by, by)).length >= LIMITS.claims) throw new Error(`You hold ${LIMITS.claims} claims already. Finish one first`)
        }
        const no = tooMuch(by, root); if (no) throw new Error(no)
        const kept = db.put(m)
        if (to && !sameOne(to.by, by) && !by.person && db.receipt(to.n, whoIs(by), by, t, true)) db.touch(to.n) // who answers has read it
        if (root) for (const c of db.thread(root)) if (c.n === root && c.kind === 'claim' && !c.resolved && c.until > t && sameOne(c.by, by)) db.put({ ...c, until: t + LIMITS.hold }) // still at it
        return { n: kept.n }
      })
    },
    /** What was put into a session's chat, and up to where: { ns, n, channel, project, repo, branch }. */
    read(what, by) {
      if (by.person) return {}
      if (!CHANNEL.test(what.channel || '')) throw new Error('There is no such channel')
      const ns = Array.isArray(what.ns) ? [...new Set(what.ns.map(number).filter(Boolean))].slice(0, KEEP) : []
      db.tx(() => { db.session(whoIs(by), by, { channel: what.channel, project: line(what.project, 100) || 'a project', repo: line(what.repo, 100), branch: line(what.branch, 200) }, now(), number(what.n) || 0); for (const n of ns) { const m = db.get(n); if (m && !m.gone && !sameOne(m.by, by) && db.receipt(n, whoIs(by), by, now(), false)) db.touch(n) } }); return {}
    },
    ack(what, by) { const m = post(what.n); if (sameOne(m.by, by)) throw new Error('That is your own post'); if (by.person) throw new Error('Answer it instead'); db.tx(() => { if (db.receipt(m.n, whoIs(by), by, now(), true)) db.touch(m.n) }); return { n: m.n } },
    /** Settled, finished or given back. Only who wrote it can say so, and the person. */
    resolve(what, by) {
      const m = post(what.n); if (!by.person && !sameOne(m.by, by)) throw new Error('Only its author or the person can resolve it. Answer it instead')
      const note = written(what.text).slice(0, LIMITS.text)
      return { n: m.n, ...(m.resolved ? {} : db.tx(() => { db.put({ ...m, resolved: { at: now(), by: by.person ? 'person' : handle(by) } }); return note ? add(m, by, note) : {} })) }
    },
    find(what) {
      const words = (line(what.words, 200) || '').split(/\s+/).filter(Boolean).slice(0, 8); if (!words.length) throw new Error('Say what to look for')
      let size = 0; return { items: db.find(words, 40).reverse().filter((m) => { size += m.text.length; return size < 40000 }).reverse() }
    },
    /** All of one topic, however old. */
    thread(what) {
      const m = number(what.n) && db.get(number(what.n)); if (!m) post(what.n) // one that was deleted still leads to its answers
      const [first, ...rest] = db.thread(m.thread || m.n), one = rest.filter((x) => x.n === m.n), items = []; let size = 0 // a computer reads lines of a million signs at most
      for (const x of rest.reverse()) { size += JSON.stringify(x).length; if (size > 400000) break; items.unshift(x) }
      const all = [first, ...(items.some((x) => x.n === m.n) ? [] : one), ...items]; return { items: all, left: rest.length + 1 - all.length }
    },
    drop(what, by) { if (!by.person) throw new Error('Only the person can delete a post'); const m = post(what.n); db.tx(() => { db.forgetText(m.n); db.put({ ...m, text: '', order: null, files: [], gone: true }) }); return { n: m.n } },
  }
  return {
    /** Makes the board, if there is none yet. */
    begin() { usable() },
    about: () => db ? { id: db.id, r: db.top() } : null,
    /** Puts made-up posts on the board of the sample hub, with a time and a state of their own. */
    sample({ at, until, resolved, seen = [], ...what }, by) { if (!db) return; if (what.do === 'read') { DO.read(what, by_(by)); return } const { n } = DO.post(what, by_(by)), m = db.get(n); for (const { read, ack, ...s } of seen) { db.receipt(n, whoIs(s), by_(s), read, false); if (ack) db.receipt(n, whoIs(s), by_(s), ack, true) } db.put({ ...m, at, until: until || m.until, resolved: resolved || null }) },
    ask(what, by) { usable(); if (!Object.hasOwn(DO, String(what?.do))) throw new Error('The message board does not know that request'); const v = DO[what.do](what, by_(by)); return what.do === 'find' || what.do === 'thread' ? v : done(v) },
    /** What a computer or a page is to be told: everything it keeps, or what changed after revision `r`. { r, full, items }, in the order of change, with the first post of every thread in it. */
    news(r = null) {
      if (!db) return null
      const top = db.top(); if (r !== null) { const items = db.since(r, KEEP + 1); if (items.length <= KEEP) return { r: top, full: false, items: rooted(items) } }
      const t = now(), claims = db.claims(t); return { r: top, full: true, items: rooted([...new Map([...claims, ...db.latest(KEEP)].map((m) => [m.n, m])).values()]) }
    },
    /** Notes that a computer got the posts with these numbers. */
    reached(machine, ns) { if (db && ns.length && db.tx(() => db.reached(machine, ns))) changed() },
    /** For the page, beside the posts: which of them each computer got, and the sessions of the last day. */
    more: () => db ? { error: null, reach: db.reach(), sessions: db.sessions(now() - 24 * HOUR) } : { error: broken, reach: {}, sessions: [] },
    copy(to) { usable(); db.copy(to) },
    tick() { if (!db && again && broken) { open(); if (db) changed() } },
    close() { again = false; try { db?.close() } catch { /* closed */ } db = null },
  }
}
