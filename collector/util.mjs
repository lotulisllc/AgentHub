import { spawn, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, openSync, readSync } from 'node:fs'

/** Bytes `from` to the end of a file, as { lines, end }: whole lines only, `end` is where the next read starts. */
export function linesFrom(path, from = 0, max = 64 * 1024 * 1024) {
  const fd = openSync(path, 'r')
  try {
    const size = fstatSync(fd).size
    const start = Math.max(from, size - max, 0), buf = Buffer.alloc(Math.max(0, size - start))
    let n = 0
    while (n < buf.length) { const r = readSync(fd, buf, n, buf.length - n, start + n); if (!r) break; n += r }
    let a = 0
    if (start > from) a = buf.indexOf(10) + 1 // the first line was cut
    const b = buf.subarray(0, n).lastIndexOf(10) + 1
    return { lines: b > a ? buf.toString('utf8', a, b).split('\n').filter(Boolean) : [], end: start + b }
  } finally { closeSync(fd) }
}
export const tailLines = (path, max = 256 * 1024) => linesFrom(path, 0, max).lines
/** The first line of a file, or '' when it is longer than `max`. */
export function firstLine(path, max = 2 * 1024 * 1024) {
  const fd = openSync(path, 'r')
  try {
    const buf = Buffer.alloc(Math.min(max, fstatSync(fd).size)), n = readSync(fd, buf, 0, buf.length, 0), at = buf.subarray(0, n).indexOf(10)
    return at < 0 ? '' : buf.toString('utf8', 0, at)
  } finally { closeSync(fd) }
}
/** Counts the same step taken again and again: { key, n }. Steps that only look whether something is ready are left out. */
export function stepAfter(was, name, input) {
  if (/^(write_stdin|wait|update_plan|BashOutput|TaskOutput|TaskGet|TaskList|ListAgents|Monitor|ScheduleWakeup)$/i.test(String(name))) return was
  const key = createHash('sha1').update(`${name}\n${typeof input === 'string' ? input : JSON.stringify(input) ?? ''}`).digest('hex')
  return { key, n: was?.key === key ? was.n + 1 : 1 }
}
/** Whether an agent's error says that the plan or its credit is used up. */
export const outOfUsage = (s) => /usage.?limit|hit your .*limit|limit reached|rate_limit|insufficient_quota|credit balance/i.test(String(s || ''))
export const parse = (line) => { try { return JSON.parse(line) } catch { return null } }
export const short = (s, n = 220) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }
/** Agent text without its Markdown marks, on one line. */
export const plain = (s, n) => short(String(s ?? '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/^\s*(#{1,6}|[-*])\s+/gm, '').replace(/\*\*|`/g, ''), n)

// Every command started here is stopped with its own children: on a timeout, and when this process ends.
const win = process.platform === 'win32', nested = !!process.env.AGENT_HUB_CHILD, running = new Set()
function signal(child, name) {
  if (win) { spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); return }
  try { process.kill(nested ? child.pid : -child.pid, name) } catch { /* already gone */ }
}
export async function stopAll(grace = 500) {
  const mine = [...running]
  for (const c of mine) signal(c, 'SIGTERM')
  const until = Date.now() + grace
  while (mine.some((c) => running.has(c)) && Date.now() < until) await new Promise((r) => setTimeout(r, 25))
  for (const c of mine) signal(c, 'SIGKILL') // the whole group, so a grandchild that ignored the first signal goes too
}
export const run = (cmd, args, { cwd, env = process.env, timeout = 30000, max = 32 * 1024 * 1024, windowsVerbatimArguments = false } = {}) => new Promise((resolve) => {
  // A command started by a plug-in stays in the plug-in's process group, so stopping the plug-in stops it.
  const child = spawn(cmd, args, { cwd, env: { ...env, AGENT_HUB_CHILD: '1' }, windowsHide: true, windowsVerbatimArguments, detached: !win && !nested, stdio: ['ignore', 'pipe', 'pipe'] })
  const out = []
  let size = 0, err = '', why = '', done = false
  const finish = (ok) => {
    if (done) return
    done = true; clearTimeout(timer); clearTimeout(hard); running.delete(child)
    if (!win && !nested && child.pid) signal(child, 'SIGKILL') // what it left running, even when it ended by itself
    resolve({ ok: ok && !why, out: Buffer.concat(out).toString('utf8'), err: ok && !why ? '' : short(why || err || 'the command failed') })
  }
  let hard
  const stop = (reason) => {
    if (why) return
    why = reason; signal(child, 'SIGTERM')
    hard = setTimeout(() => { signal(child, 'SIGKILL'); child.stdout.destroy(); child.stderr.destroy(); finish(false) }, 1000)
  }
  const timer = setTimeout(() => stop(`no answer in ${Math.round(timeout / 1000)} seconds`), timeout)
  running.add(child)
  child.stdout.on('data', (d) => { size += d.length; if (size > max) stop('the answer was too large'); else out.push(d) })
  child.stderr.on('data', (d) => { err = (err + d).slice(-2000) })
  child.on('error', (e) => { err = e.message; finish(false) }).on('close', (code) => finish(code === 0))
})
/** When each process started, as pid -> ms. A pid is missing when the system cannot say. */
export async function processStarts(pids) {
  const out = new Map()
  if (!pids.length || process.platform === 'win32') return out
  const r = await run('ps', ['-o', 'pid=,lstart=', '-p', pids.join(',')], { env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' }, timeout: 5000 })
  for (const l of r.out.split('\n')) { const m = /^\s*(\d+)\s+(.+?)\s*$/.exec(l), at = m && Date.parse(`${m[2]} UTC`); if (at) out.set(Number(m[1]), at) }
  return out
}
