// Where the Message Board is kept: one SQLite file, which only the hub opens. Node has SQLite itself, so nothing is installed.
// The rules of the board are in board.mjs; this only keeps and finds. Another kind of storage needs the same functions.
import { mkdirSync } from 'node:fs'
import { createRequire } from 'node:module'
import { randomUUID } from 'node:crypto'
import { dirname } from 'node:path'

const TABLES = `
create table if not exists about (k text primary key, v text not null);
create table if not exists posts (n integer primary key, id text not null unique, r integer not null, at integer not null, kind text not null, text text not null, channel text not null, project text not null, repo text, branch text, work text, files text,
  person integer not null, agent text not null, session text, machine text not null, computer text not null, reply integer, thread integer, until integer, resolved integer, resolver text, gone integer not null default 0);
create index if not exists posts_r on posts (r); create index if not exists posts_thread on posts (thread); create index if not exists posts_at on posts (at);
create table if not exists receipts (n integer not null, who text not null, agent text not null, session text, machine text not null, computer text not null, read integer not null, ack integer, primary key (n, who)) without rowid;
create table if not exists sessions (who text primary key, agent text not null, session text, machine text not null, computer text not null, channel text not null, project text not null, repo text, branch text, at integer not null, n integer not null) without rowid;
create table if not exists reach (machine text primary key, ns text not null) without rowid;`
const FORM = '1', COLS = ['n', 'id', 'r', 'at', 'kind', 'text', 'channel', 'project', 'repo', 'branch', 'work', 'files', 'person', 'agent', 'session', 'machine', 'computer', 'reply', 'thread', 'until', 'resolved', 'resolver', 'gone']
const rowOf = (m) => ({ n: m.n, id: m.id, r: m.r, at: m.at, kind: m.kind, text: m.text, channel: m.channel, project: m.project, repo: m.repo, branch: m.branch, work: m.order, files: m.files?.length ? JSON.stringify(m.files) : null, person: m.by.person ? 1 : 0, agent: m.by.agent, session: m.by.id, machine: m.by.machine, computer: m.by.on, reply: m.reply, thread: m.thread, until: m.until, resolved: m.resolved?.at, resolver: m.resolved?.by, gone: m.gone ? 1 : 0 })
const postOf = (x, seen) => ({ n: x.n, id: x.id, r: x.r, at: x.at, kind: x.kind, text: x.text, channel: x.channel, project: x.project, repo: x.repo, branch: x.branch, order: x.work, files: x.files ? JSON.parse(x.files) : [], by: { person: !!x.person, agent: x.agent, id: x.session, machine: x.machine, on: x.computer }, reply: x.reply, thread: x.thread, until: x.until, resolved: x.resolved ? { at: x.resolved, by: x.resolver } : null, gone: !!x.gone, seen })

/** Node's own SQLite. Throws with `old` when this Node has none. */
export function sqlite() {
  const say = process.emitWarning; process.emitWarning = (w, ...x) => { if (!/SQLite/.test(String(w?.message || w))) say.call(process, w, ...x) } // that it is new in Node is nothing the person can act on
  try { return createRequire(import.meta.url)('node:sqlite').DatabaseSync } catch { throw Object.assign(new Error(`The message board needs Node 22.13 or later on the hub's computer. This is ${process.versions.node}`), { old: true }) } finally { process.emitWarning = say }
}
/** Opens the board's file, or makes it. Throws with `locked` when another hub has it. */
export function boardStore(file) {
  const Database = sqlite()
  if (file !== ':memory:') mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const was = process.umask(0o077); let db
  try {
    db = new Database(file)
    // One program at a time has the file, from here until it ends, however it ends.
    db.exec('pragma locking_mode = exclusive; pragma journal_mode = delete; pragma synchronous = full; pragma busy_timeout = 0; begin exclusive; commit')
    const has = db.prepare("select 1 from sqlite_master where name = 'about'").get(), form = has ? db.prepare("select v from about where k = 'form'").get()?.v : FORM
    if (form !== FORM) throw new Error('it was made by a newer Swarm')
    db.exec(TABLES); const first = db.prepare('insert or ignore into about values (?, ?)'); first.run('form', FORM); first.run('id', randomUUID()); first.run('r', '0'); first.run('n', '0')
  } catch (e) { try { db?.close() } catch { /* was not open */ } throw Object.assign(e, { locked: e.errcode === 5 }) } finally { process.umask(was) }
  const made = new Map(), q = (sql) => { if (!made.has(sql)) made.set(sql, db.prepare(sql)); return made.get(sql) }, about = (k) => q('select v from about where k = ?').get(k).v, set = (k, v) => q('update about set v = ? where k = ?').run(String(v), k)
  const whole = (rows) => rows.map((x) => postOf(x, q('select agent, session as id, machine, computer as "on", read, ack from receipts where n = ? order by read').all(x.n).map((s) => ({ ...s })))), one = (x) => x ? whole([x])[0] : null
  const put = q(`insert into posts (${COLS.join()}) values (${COLS.map((c) => `:${c}`).join()}) on conflict (n) do update set ${COLS.slice(2).map((c) => `${c} = excluded.${c}`).join()}`)
  const next = (k) => { const v = Number(about(k)) + 1; set(k, v); return v }
  return {
    id: about('id'), top: () => Number(about('r')),
    /** All of `f`, or nothing of it. */
    tx(f) { db.exec('begin immediate'); try { const v = f(); db.exec('commit'); return v } catch (e) { try { db.exec('rollback') } catch { /* it was undone already */ } throw e } },
    /** Keeps a post, new or changed, under a new revision. Gives it as it is now. */
    put(m) { const x = { ...m, n: m.n || next('n'), r: next('r') }; put.run(Object.fromEntries(Object.entries(rowOf(x)).map(([k, v]) => [k, v ?? null]))); return x },
    touch(n) { q('update posts set r = ? where n = ?').run(next('r'), n) },
    get: (n) => one(q('select * from posts where n = ?').get(n)), byId: (id) => one(q('select * from posts where id = ?').get(id)),
    since: (r, most) => whole(q('select * from posts where r > ? order by r limit ?').all(r, most)),
    latest: (most) => whole(q('select * from posts where gone = 0 order by n desc limit ?').all(most)).reverse(),
    claims: (now) => whole(q("select * from posts where kind = 'claim' and gone = 0 and resolved is null and until > ? order by n").all(now)),
    thread: (n) => whole(q('select * from posts where thread = ? or n = ? order by n').all(n, n)),
    /** How often one posted since then, and how often its computer did. */
    busy: (by, from) => ({ one: q('select count(*) as c from posts where person = 0 and at > ? and machine = ? and agent = ? and session is ?').get(from, by.machine, by.agent, by.id ?? null).c, all: q('select count(*) as c from posts where person = 0 and at > ? and machine = ?').get(from, by.machine).c }),
    /** Posts that hold every one of these words somewhere: in the text, or in who, where and what it is about. */
    find: (words, most) => { const like = words.map(() => `(text || ' ' || agent || ' ' || coalesce(session, '') || ' ' || project || ' ' || coalesce(repo, '') || ' ' || coalesce(branch, '') || ' ' || coalesce(work, '') || ' ' || computer || ' ' || kind) like ? escape '\\'`).join(' and '); return whole(db.prepare(`select * from posts where gone = 0 and ${like} order by n desc limit ?`).all(...words.map((w) => `%${w.replace(/[\\%_]/g, '\\$&')}%`), most)).reverse() },
    /** Notes that a session read a post, or acknowledged it. Gives whether that is new. */
    receipt(n, who, by, at, ack) {
      const is = q('insert or ignore into receipts values (?, ?, ?, ?, ?, ?, ?, null)').run(n, who, by.agent, by.id ?? null, by.machine, by.on, at).changes > 0
      return (ack && q('update receipts set ack = ? where n = ? and who = ? and ack is null').run(at, n, who).changes > 0) || is
    },
    forgetText(n) { q('delete from receipts where n = ?').run(n) },
    session(who, by, p, at, n) { q('insert into sessions values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) on conflict (who) do update set channel = excluded.channel, project = excluded.project, repo = excluded.repo, branch = excluded.branch, computer = excluded.computer, at = excluded.at, n = max(n, excluded.n)').run(who, by.agent, by.id ?? null, by.machine, by.on, p.channel, p.project, p.repo ?? null, p.branch ?? null, at, n) },
    sessions: (from) => q('select agent, session as id, machine, computer as "on", channel, project, repo, branch, at, n from sessions where at > ? order by at desc limit 200').all(from).map((s) => ({ ...s })),
    /** Which posts a computer got, as ranges [from, to]: one that joins late never gets the oldest. Gives whether any is new. */
    reached(machine, ns) {
      const was = q('select ns from reach where machine = ?').get(machine)?.ns || '[]', out = []
      for (const [a, b] of [...JSON.parse(was), ...ns.map((n) => [n, n])].sort((x, y) => x[0] - y[0])) { const last = out.at(-1); if (last && a <= last[1] + 1) last[1] = Math.max(last[1], b); else out.push([a, b]) }
      const is = JSON.stringify(out); if (is === was) return false
      q('insert into reach values (?, ?) on conflict (machine) do update set ns = excluded.ns').run(machine, is); return true
    },
    reach: () => Object.fromEntries(q('select * from reach').all().map((x) => [x.machine, JSON.parse(x.ns)])),
    /** A whole copy in a file of its own, while the board goes on. */
    copy(to) { db.prepare('vacuum into ?').run(to) },
    close() { db.close() },
  }
}
