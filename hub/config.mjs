// What the hub and the swarm command both need to know: which hub this is, its settings, and how a computer is reached.
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { createServer } from 'node:net'
import { homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { WAS, dataDir } from '../collector/names.mjs'

export const top = join(dirname(fileURLToPath(import.meta.url)), '..')
export const VERSION = JSON.parse(readFileSync(join(top, 'package.json'), 'utf8')).version

// Several hubs can run on one computer. The first has no name; another is chosen with SWARM_NAME (swarm --hub <name>).
export const isName = (s) => /^[a-z0-9][a-z0-9-]{0,30}$/.test(s)
export const hubName = () => { const n = process.env.SWARM_NAME || ''; if (n && !isName(n)) throw new Error(`"${n.replace(/[^\x20-\x7e]/g, '?').slice(0, 40)}" cannot be the name of a hub. Use small letters, digits and "-"`); return n }
const own = () => dataDir(homedir()), others = () => join(own(), 'hubs')
/** Where one hub keeps what is its own: its log, its chosen window and what it found on the network. */
export const hubDir = (name = hubName()) => name ? join(others(), name) : own()
/** The name it has when macOS starts it at login (bin/service.mjs). */
const label = (of, name) => `local.${of}${name ? `.hub.${name}` : ''}`
export const newService = (name = hubName()) => label('swarm', name), oldService = (name = hubName()) => label(WAS, name)
export const plistOf = (l) => join(homedir(), 'Library', 'LaunchAgents', `${l}.plist`)
/** The one that is there: under its old name until it is installed again. */
export const service = (name = hubName()) => !existsSync(plistOf(newService(name))) && existsSync(plistOf(oldService(name))) ? oldService(name) : newService(name)
/** Whether what answers on a port is a hub. One of before the new name is one too. */
export const isHub = (o) => o?.app === 'swarm' || o?.app === WAS
function pathOf(name) {
  const given = name ? join(hubDir(name), 'machines.json') : resolve(process.env.SWARM_CONFIG || join(top, 'machines.json'))
  return existsSync(given) ? realpathSync(given) : given // a link stays a link, and one file has one name
}
function read(path) {
  let cfg = { machines: [{ id: 'local', name: 'This computer', type: 'local' }] }
  if (existsSync(path)) try { cfg = JSON.parse(readFileSync(path, 'utf8')) } catch (e) { throw new Error(`${path} cannot be read: ${e.message}`) }
  if (!Array.isArray(cfg?.machines) || cfg.machines.some((m) => !m || typeof m.id !== 'string')) throw new Error(`${path} needs a list "machines", each with an "id"`)
  return cfg
}
export function settings(name = hubName()) {
  const path = pathOf(name)
  if (name && !existsSync(path)) throw new Error(`There is no hub called "${name}"`)
  const cfg = read(path)
  return { cfg, path, name, port: Number((!name && process.env.SWARM_PORT) || cfg.port || 4780) }
}
/** Where a hub keeps what it found on the network. One started with other settings has a file of its own. */
export const networkFile = ({ path, name }) => join(hubDir(name), !name && process.env.SWARM_CONFIG ? `network-${createHash('sha256').update(path).digest('hex').slice(0, 12)}.json` : 'network.json')
/** Where a hub keeps its queue, in the same way. */
export const queueFile = (at) => networkFile(at).replace(/network([^\\/]*)$/, 'queue$1')
/** Where a hub keeps its message board. */
export const boardFile = (at) => networkFile(at).replace(/network([^\\/]*)\.json$/, 'board$1.sqlite')
/** The named hubs on this computer: [{ name, port }]. */
export function namedHubs() {
  let names; try { names = readdirSync(others()).filter(isName).sort() } catch { return [] }
  return names.flatMap((name) => { try { return [{ name, port: settings(name).port }] } catch { return [] } })
}
const free = (port) => new Promise((r) => { const s = createServer().on('error', () => r(false)).listen(port, '127.0.0.1', () => s.close(() => r(true))) })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
/** Makes a new, empty hub with a port of its own. False when it is there already. One at a time, so two cannot take one port. */
export async function makeHub(name) {
  const path = join(hubDir(name), 'machines.json'), lock = join(others(), '.lock')
  if (existsSync(path)) return false
  mkdirSync(others(), { recursive: true, mode: 0o700 })
  for (let n = 0; ; n += 1) {
    try { mkdirSync(lock); break } catch (e) { if (e.code !== 'EEXIST' && e.code !== 'EPERM') throw e }
    if (n >= 100) throw new Error(`Another hub is being made. Try again. If this stays, delete ${lock}`)
    await wait(100)
  }
  try {
    if (existsSync(path)) return false
    let first = 4780; try { first = settings('').port } catch { /* the first hub's settings are broken; not this one's worry */ }
    const taken = new Set([first, 4780, 4781, ...namedHubs().map((h) => h.port)])
    let port = 4790; while (port < 5790 && (taken.has(port) || !await free(port))) port += 1
    if (port === 5790) throw new Error('No free port was found for a new hub')
    mkdirSync(hubDir(name), { recursive: true, mode: 0o700 })
    writeFileSync(path, `${JSON.stringify({ port, machines: [] }, null, 2)}\n`, { mode: 0o600, flag: 'wx' })
    return true
  } finally { rmSync(lock, { recursive: true, force: true }) }
}
/** How this hub is called in a terminal. */
export const swarm = () => `swarm${hubName() ? ` --hub ${hubName()}` : ''}`
/** Changes the settings file: `f` gets what is in it now. The new file is also the lock, so two changes cannot undo each other. */
export function changeSettings(f) {
  const { path } = settings(), next = `${path}.new`
  try { writeFileSync(next, '', { mode: 0o600, flag: 'wx' }) } catch (e) { throw e.code === 'EEXIST' ? new Error(`Something else is changing ${path}. Try again. If this stays, delete ${next}`) : e }
  try { writeFileSync(next, `${JSON.stringify(f(settings().cfg), null, 2)}\n`); renameSync(next, path) } catch (e) { rmSync(next, { force: true }); throw e }
}
export const sshArgs = (host, command) => ['-T', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=8', '-o', 'ServerAliveInterval=5', '-o', 'ServerAliveCountMax=3', '--', host, command]
/** The command that starts a computer's collector, as [command, arguments]. */
export function collector(m, ...more) {
  if (m.type === 'ssh') return ['ssh', sshArgs(m.host, [m.command, ...more].join(' '))]
  if (m.type === 'command') return [m.command[0], [...m.command.slice(1), ...more]]
  return [process.execPath, [join(top, 'collector', 'collect.mjs'), ...more]]
}
