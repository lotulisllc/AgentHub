// Getting a computer ready: is it reachable over SSH, is what it needs there, and what to do when it is not.
import { homedir } from 'node:os'
import { relative } from 'node:path'
import { WAS } from '../collector/names.mjs'
import { run } from '../collector/util.mjs'
import { swarm, changeSettings, collector, sshArgs, top } from './config.mjs'

/** Text from another computer, without the characters that can steer a terminal. */
export const clean = (s) => String(s ?? '').replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim()
export const quote = (s) => /^[\w@%+=:,./-]+$/.test(s) ? s : `'${s.replace(/'/g, `'\\''`)}'`
export const isHost = (h) => typeof h === 'string' && h.length < 256 && /^[\w.@:%[\]-]+$/.test(h) && !h.startsWith('-')
const HINTS = [
  [/Permission denied/i, (h) => [`Its SSH login needs a key, or another user name. On this computer: ssh-copy-id ${h}`, `ssh-copy-id ${h}`]],
  [/Host key verification failed/i, (h) => [`This computer has not met it yet. Run "ssh ${h}" once, compare the fingerprint, and accept it`, `ssh ${h}`]],
  [/Could not resolve|not known|No such host/i, () => ['Its name was not found. Check the name in ~/.ssh/config, or use its address']],
  [/refused/i, () => ['It does not accept SSH. On a Mac: System Settings, General, Sharing, Remote Login']],
  [/timed out|no answer in|No route|unreachable/i, () => ['It does not answer. Is it awake and on the same network? On a Mac, Remote Login must be on: System Settings, General, Sharing']],
]
/** What to do about an SSH error: { todo, command }, or null when it is not a known one. */
export function hint(err, host) { const h = HINTS.find(([re]) => re.test(err || ''))?.[1](quote(host || '')); return h ? { todo: h[0], command: h[1] || null } : null }
/** Asks a computer's collector about itself: { report } or { error, hint }. */
export async function examine(m) {
  const r = await run(...collector(m, '--doctor'), { timeout: 45000 })
  for (const l of r.out.split('\n')) {
    let d; try { d = JSON.parse(l) } catch { continue }
    if (d?.type === 'doctor' && Array.isArray(d.agents) && Array.isArray(d.problems)) return { report: d }
    if (d?.type === 'hello') return { error: 'It has an older version of Swarm. Copy this folder to it again' }
  }
  return { error: clean(r.err || 'It gave no answer that could be read'), hint: hint(r.err, m.host)?.todo }
}
/** A shell script that finds Node and this folder on another Mac or Linux computer. */
function probe(at) {
  const mine = relative(homedir(), top), own = mine && !mine.startsWith('..') ? mine : null
  const inHome = (p) => `"$HOME"/${quote(p)}`, place = (p) => p.startsWith('~/') ? inHome(p.slice(2)) : quote(p)
  const dirs = at ? [place(at)] : [...(own ? [inHome(own)] : []), ...['', 'Projects/', 'Documents/Projects/'].flatMap((d) => ['swarm', 'Swarm', 'AgentHub', WAS].map((n) => inHome(d + n)))]
  return `for n in "$(command -v node)" /usr/local/bin/node /opt/homebrew/bin/node "$HOME/.local/bin/node" "$HOME/.volta/bin/node" "$HOME"/.nvm/versions/node/*/bin/node; do [ -x "$n" ] && "$n" -e 'process.exit(parseInt(process.versions.node)>=20?0:1)' </dev/null && { echo "NODE=$n"; break; }; done; `
    + `for d in ${dirs.join(' ')}; do [ -f "$d/collector/collect.mjs" ] && { echo "HUB=$d"; break; }; done; echo REACHED`
}
/** Looks whether `host` can be one of the hub's computers: { command } that starts its collector, or { problem, todo, command: what to run here }. */
export async function prepare(host, at) {
  const r = await run('ssh', sshArgs(host, `sh -c ${quote(probe(at))}`), { timeout: 30000 })
  const got = (k) => new RegExp(`^${k}=(.+)$`, 'm').exec(r.out)?.[1].trim()
  if (!/^REACHED/m.test(r.out)) {
    const h = hint(r.err, host)
    return { problem: `It could not be used: ${clean(r.err || 'it did not run the check')}`, todo: h?.todo || 'On Windows, say how its collector starts. In a terminal on this computer, with the right path:', run: h ? h.command : `${swarm()} add ${quote(host)} --command "node C:\\path\\to\\swarm\\collector\\collect.mjs"` }
  }
  if (!got('NODE')) return { problem: 'It was reached, but Node 20 or later was not found on it', todo: 'Install it there from nodejs.org, then try again', run: null }
  if (!got('HUB')) {
    const own = relative(homedir(), top), to = own.startsWith('..') ? 'swarm' : own
    return { problem: 'It was reached, but Swarm is not on it', todo: `Copy it there, then try again. If it is there in another folder: ${swarm()} add ${host} --at <folder>. To copy it, in a terminal on this computer:`,
      run: `ssh ${quote(host)} mkdir -p ${quote(quote(to))} && rsync -a --exclude .git --exclude local --exclude machines.json --exclude collector.json --exclude hub.log ${quote(`${top.replace(/\/$/, '')}/`)} ${quote(host)}:${quote(to)}/` }
  }
  return { command: `${quote(got('NODE'))} ${quote(`${got('HUB')}/collector/collect.mjs`)}` }
}
/** Writes a computer into the settings, with an id of its own. Gives the entry. */
export function enlist({ name, ...m }) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'computer', entry = { id: slug, name, ...m }
  changeSettings((now) => { // as it is now: the check took a while
    if (now.machines.some((x) => m.type === 'local' ? (x.type || 'local') === 'local' : x.host === m.host)) throw new Error(`${m.host || 'This computer'} is already one of the hub's computers`)
    for (let n = 2; now.machines.some((x) => x.id === entry.id); n += 1) entry.id = `${slug}-${n}`
    return { ...now, machines: [...now.machines, entry] }
  })
  return entry
}
