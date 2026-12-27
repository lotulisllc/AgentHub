// How this computer is doing. Rounded, so that small changes are not sent all the time.
import { readFileSync, readdirSync, statfsSync } from 'node:fs'
import { availableParallelism, cpus, freemem, homedir, platform, release, totalmem, uptime } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { run } from '../util.mjs'

const mac = platform() === 'darwin', GB = 2 ** 30, round = (n, to) => Math.round(n / to) * to
const hub = () => { try { return JSON.parse(readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'package.json'), 'utf8')).version } catch { return '' } }
async function system() {
  if (mac) { const r = await run('sw_vers', ['-productVersion'], { timeout: 5000 }); return `macOS ${r.out.trim()}`.trim() }
  if (platform() === 'win32') return `Windows ${release()}`
  try { return /^PRETTY_NAME="?([^"\n]+)/m.exec(readFileSync('/etc/os-release', 'utf8'))[1] } catch { return `${platform()} ${release()}` }
}
/** Percent of the battery, or null without one, or on Windows. */
async function battery() {
  if (mac) { const m = /InternalBattery.*?(\d+)%;\s*([a-z ]+)/.exec((await run('pmset', ['-g', 'batt'], { timeout: 5000 })).out); return m && /^discharging/.test(m[2]) ? Number(m[1]) : null }
  try { const at = '/sys/class/power_supply', b = readdirSync(at).find((n) => /^BAT/.test(n)); return b && /Discharging/.test(readFileSync(join(at, b, 'status'), 'utf8')) ? Number(readFileSync(join(at, b, 'capacity'), 'utf8')) : null } catch { return null }
}
async function memory() {
  const total = totalmem()
  // What macOS calls free leaves out what it can give back at once, so it is asked how much is really left.
  const left = mac ? Number(/free percentage: (\d+)%/.exec((await run('memory_pressure', ['-Q'], { timeout: 5000 })).out)?.[1] ?? NaN) / 100 * total : freemem()
  return Number.isFinite(left) ? { total, used: round(total - left, GB / 4) } : null
}
const times = () => cpus().reduce((s, c) => { const all = Object.values(c.times).reduce((x, y) => x + y, 0); return { all: s.all + all, idle: s.idle + c.times.idle } }, { all: 0, idle: 0 })
export function healthReader() {
  let was = times(), about = null; const up = round(Date.now() - uptime() * 1000, 60000)
  /** Processor use is since the last reading; the first one takes a quarter of a second to have something to compare. */
  return async () => {
    if (!about) { about = { system: await system(), node: process.versions.node, hub: hub(), up, cores: availableParallelism() }; was = times(); await new Promise((r) => setTimeout(r, 250)) }
    const now = times(), all = now.all - was.all, cpu = all > 0 ? round((1 - (now.idle - was.idle) / all) * 100, 5) : null; was = now
    let disk = null; try { const s = statfsSync(homedir()); disk = { total: s.blocks * s.bsize, free: round(s.bavail * s.bsize, GB / 4) } } catch { /* not said */ }
    return { ...about, cpu, memory: await memory(), disk, battery: await battery() }
  }
}
