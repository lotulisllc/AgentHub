// Whether there is a newer Swarm, and getting it. It comes from where this folder was cloned from, with git, and nothing else is asked.
// The hub only looks. Getting it is done by "swarm update" (bin/swarm.mjs), also when the button on the page is pressed.
import { spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { dataDir } from '../collector/names.mjs'
import { run } from '../collector/util.mjs'
import { VERSION, top } from './config.mjs'

const DAY = 86400000, numbers = (v) => /^(\d+)\.(\d+)\.(\d+)$/.exec(v || '')?.slice(1).map(Number)
/** Whether version `a` is newer than `b`. */
export function newer(a, b) { const x = numbers(a), y = numbers(b); if (!x || !y) return false; const i = x.findIndex((n, k) => n !== y[k]); return i >= 0 && x[i] > y[i] }
/** What CHANGELOG.md says of the versions after `since`: [{ version, lines }], as plain text. */
export const newsIn = (text, since) => String(text).split(/^## /m).slice(1).flatMap((part) => {
  const [head, ...rest] = part.split(/\r?\n/), version = head.split(' ')[0]; if (!newer(version, since)) return []
  return [{ version, lines: rest.map((l) => l.replace(/^\s*- /, '').replace(/ ?\[(More|How to move over)\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/\*\*|`/g, '').trim()).filter(Boolean).map((l) => l.slice(0, 600)).slice(0, 20) }]
}).slice(0, 10)

/** Git in Swarm's own folder. It never waits for a person to type a password. */
function git(folder, args, timeout = 20000) {
  const env = { ...process.env, GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', GIT_SSH_COMMAND: process.env.GIT_SSH_COMMAND || 'ssh -o BatchMode=yes -o ConnectTimeout=8' }
  for (const k of ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_ASKPASS', 'SSH_ASKPASS']) delete env[k]
  return run('git', ['-c', 'gc.auto=0', '-c', 'maintenance.auto=false', '-c', 'core.askPass=', '-C', folder, ...args], { env, timeout })
}
const YOURS = 'You can still update by hand with git'
/**
 * Looks for a newer version: { latest, sha, from, news, stop }. `stop` says why it cannot be put in by itself. Throws when it could not look.
 * With `sha` it asks nobody: it is about that very version, which was found before.
 */
export async function look({ folder = top, sha = null, now = VERSION } = {}) {
  const must = async (args, why, time) => { const r = await git(folder, args, time); if (!r.ok) throw new Error(why ? `${why}: ${r.err}` : r.err); return r.out.trim() }
  const at = await git(folder, ['rev-parse', '--show-prefix'])
  if (!at.ok || at.out.trim()) throw new Error('This copy of Swarm was not made with "git clone", so it cannot look for a newer one')
  const branch = await git(folder, ['symbolic-ref', '--short', '-q', 'HEAD']), name = branch.out.trim(), up = branch.ok && await git(folder, ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}'])
  if (!up?.ok) throw new Error('Swarm\'s folder is on a branch that does not come from anywhere, so there is nothing to compare it with')
  if (!sha) {
    const remote = await must(['config', `branch.${name}.remote`]), what = await must(['config', `branch.${name}.merge`])
    await must(['fetch', '--quiet', '--no-tags', '--', remote, what], 'It could not be reached', 60000)
    sha = await must(['rev-parse', '@{u}'])
  } else if (!/^[0-9a-f]{40,64}$/.test(sha) || !(await git(folder, ['merge-base', '--is-ancestor', sha, '@{u}'])).ok) throw new Error('That version is not known here. Look again')
  let about; try { about = JSON.parse(await must(['show', `${sha}:package.json`])) } catch { throw new Error('What was found is not a Swarm that can be read') }
  const latest = numbers(about.version) ? about.version : null; if (!latest) throw new Error('What was found does not say its version')
  const from = await must(['rev-parse', 'HEAD']), found = { latest, sha, from, branch: name, news: [], stop: null }; if (!newer(latest, now)) return found
  found.news = newsIn((await git(folder, ['show', `${sha}:CHANGELOG.md`])).out, now)
  const needs = /^>=\s*(\d+)/.exec(about.engines?.node || '')?.[1]
  if (needs && Number(process.versions.node.split('.')[0]) < Number(needs)) found.stop = `It needs Node ${needs} or later. This computer has ${process.versions.node}`
  else if (await must(['status', '--porcelain', '--untracked-files=no'])) found.stop = `Files of Swarm itself were changed in its folder, and they are left alone. ${YOURS}`
  else if (!(await git(folder, ['merge-base', '--is-ancestor', 'HEAD', sha])).ok) found.stop = `Swarm's folder has commits of its own, and they are left alone. ${YOURS}`
  return found
}
/** Puts the files of a version that was found in place. Git refuses, and changes nothing, when a file of yours is in the way, also one that git is told to ignore. */
export async function put(sha, folder = top) { const r = await git(folder, ['merge', '--ff-only', '--no-overwrite-ignore', '--quiet', sha], 60000); if (!r.ok) throw new Error(`The new files could not be put in place: ${r.err}`) }
/** From version `now` back to the files from before. What was changed or committed meanwhile is not thrown away: then it refuses. */
export async function back(sha, now, name, folder = top) {
  const ref = async (...a) => (await git(folder, a)).out.trim(), other = 'something else was committed or checked out there meanwhile'
  if (await ref('rev-parse', 'HEAD') !== now || await ref('symbolic-ref', '--short', '-q', 'HEAD') !== name) throw new Error(other)
  // The files first, which git refuses when they were changed. Then that one branch, and only if it still is where the update left it: so no commit can be lost.
  const files = (a, b) => git(folder, ['read-tree', '-m', '-u', a, b], 60000); await git(folder, ['update-index', '-q', '--refresh'])
  const r = await files(now, sha); if (!r.ok) throw new Error(r.err)
  if (!(await git(folder, ['update-ref', '-m', 'swarm: back to the version before', `refs/heads/${name}`, sha, now])).ok) { await files(sha, now); throw new Error(other) }
  if (await ref('symbolic-ref', '--short', '-q', 'HEAD') !== name) throw new Error(`${other}. No commit was lost: "git status" in ${folder} shows how it stands`)
}
/** Starts a hub of its own from the files as they are now: empty, on a free port and with a home of its own. Gives what is wrong, or null when it answers. */
export async function tryOut(version, folder = top) {
  const home = mkdtempSync(join(tmpdir(), 'swarm-try-')), cfg = join(home, 'machines.json'); let child, ended
  try {
    writeFileSync(cfg, JSON.stringify({ machines: [], alerts: false, search: false, updates: false }))
    const env = { ...process.env, HOME: home, USERPROFILE: home, SWARM_CONFIG: cfg, SWARM_PORT: '0' }; for (const k of ['SWARM_NAME', 'SWARM_CHILD', 'XPC_SERVICE_NAME']) delete env[k]
    child = spawn(process.execPath, [join(folder, 'hub', 'server.mjs')], { cwd: home, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }); let err = ''; child.stderr.on('data', (d) => { err = (err + d).slice(-2000) })
    ended = new Promise((r) => child.on('error', (e) => { err = e.message; r() }).on('close', r))
    const port = await Promise.race([new Promise((r) => { let out = ''; child.stdout.on('data', (d) => { out += d; const m = /localhost:(\d+)/.exec(out); if (m) r(m[1]) }) }), ended.then(() => 0), new Promise((r) => setTimeout(r, 30000, 0).unref())])
    if (!port) return /^\w*Error: (.*)$/m.exec(err)?.[1] || 'it ended, or did not answer'
    const o = await (await fetch(`http://127.0.0.1:${port}/config`, { signal: AbortSignal.timeout(10000) })).json(); return o.version === version ? null : `it says it is ${o.version}`
  } catch (e) { return e.message } finally { if (child?.pid) child.kill('SIGKILL'); await ended; rmSync(home, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }) }
}

// What was found and what was done are kept once for all hubs that run from this folder. Another copy of Swarm has files of its own.
const mark = createHash('sha256').update(top).digest('hex').slice(0, 12), file = (name) => join(dataDir(homedir()), name.replace('.', `-${mark}.`))
const read = (name) => { try { const o = JSON.parse(readFileSync(file(name), 'utf8')); return o && typeof o === 'object' ? o : null } catch { return null } }
function write(name, o) { mkdirSync(dataDir(homedir()), { recursive: true, mode: 0o700 }); const next = file(`${name}.${process.pid}.new`); writeFileSync(next, JSON.stringify(o), { mode: 0o600 }); renameSync(next, file(name)) }
export const lock = () => file('update.lock')
/** Notes how an update went: { at, from, to, error }. */
export const noted = (did) => write('updated.json', did)

/** The hub's own part: looks once a day while `on()`, and when asked. */
export function updates({ on, changed, find = look, now = Date.now }) {
  let busy = null
  const seen = () => read('update.json') || {}
  const self = {
    view: () => { const s = seen(), d = read('updated.json'), is = newer(s.latest, VERSION); return { on: on(), checked: s.checked || null, error: s.error || null, busy: !!busy, latest: is ? s.latest : null, sha: is ? s.sha : null, news: is && Array.isArray(s.news) ? s.news.filter((n) => newer(n.version, VERSION)) : [], stop: is ? s.stop || null : null, did: d && Number.isFinite(d.at) ? d : null } },
    look: () => busy ||= (async () => {
      await null; changed()
      try { write('update.json', { ...await find(), checked: now(), tried: now() }) } catch (e) { try { write('update.json', { ...seen(), tried: now(), error: String(e.message || e).slice(0, 300) }) } catch { /* its folder cannot be written to */ } } finally { busy = null; changed() }
    })(),
    /** Asked now and then. When it could not look, for one without internet, it tries again after an hour. */
    tick: () => { const s = seen(); if (on() && !busy && !(now() - (s.checked || 0) < DAY) && !(now() - (s.tried || 0) < 3500000)) return self.look() },
  }
  return self
}
