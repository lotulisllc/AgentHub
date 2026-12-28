#!/usr/bin/env node
// Runs one turn of one task and writes down what happens:  node runner.mjs <task folder> <turn>
// It is on its own: the hub and the collector can stop or restart without stopping the agent.
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { basename, delimiter, dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { agentOf } from './agents/index.mjs'
import { leaveDesktop } from './desktop.mjs'
import { argsFor, turnAfter } from './turns.mjs'
import { processStarts } from './util.mjs'

const dir = process.argv[2], file = (n) => join(dir, n), win = process.platform === 'win32'
const task = JSON.parse(readFileSync(file('task.json'), 'utf8'))
let run = JSON.parse(readFileSync(file('run.json'), 'utf8')), stopped = false, dirty = false
const save = (n, o) => { writeFileSync(file(`${n}.new`), JSON.stringify(o), { mode: 0o600 }); renameSync(file(`${n}.new`), file(n)) }
/** Whether this is still the turn the task is at: a later reply has taken over from a runner that was asleep. */
const mine = () => { try { return JSON.parse(readFileSync(file('run.json'), 'utf8')).turn === process.argv[3] } catch { return false } }
const job = process.env.SWARM_JOB // set when macOS's launcher started this (desktop.mjs)
const leave = async () => { if (job) await leaveDesktop(job); process.exit(0) }
if (!mine()) await leave()
// One runner a turn: macOS's launcher can be slow to say that it started one, and then a second is sent (tasks.mjs launch).
try { writeFileSync(file('taken'), process.argv[3], { flag: 'wx', mode: 0o600 }) } catch { await leave() }
const beat = () => writeFileSync(file('beat'), String(Date.now()), { mode: 0o600 })
beat()

const env = { ...process.env }
for (const k of Object.keys(env)) if (/^(CLAUDECODE$|CLAUDE_(?!CONFIG_DIR$)|AI_AGENT$|SWARM_|XPC_SERVICE_NAME$|CODEX_THREAD_ID$)/.test(k)) delete env[k] // not a part of another session
Object.assign(env, { SWARM_AGENT: task.agent, SWARM_TASK: task.id || basename(dir) }) // who it is, for "swarm board" in its terminal
env.PATH = [...new Set([dirname(process.execPath), ...(env.PATH || env.Path || '').split(delimiter), ...(win ? [] : ['/usr/local/bin', '/opt/homebrew/bin', join(homedir(), '.local', 'bin')])])].filter(Boolean).join(delimiter)
const [cmd, ...first] = task.command
// Who is running is written down so that a later stop or reply can find them when this process is gone (tasks.mjs endOld).
// What a review or a handover tells its agent is in a file of its own; other turns hold their prompt.
let input; try { input = readFileSync(file(`input-${process.argv[3]}.txt`), 'utf8') } catch { input = run.turns.at(-1).prompt }
const self = { pid: process.pid, start: win ? Math.round(Date.now() - process.uptime() * 1000) : (await processStarts([process.pid])).get(process.pid) || null }
if (!mine()) await leave()
save('who.json', { runner: self })
const how = agentOf(task.agent, task.how), asFile = file(`input-${process.argv[3]}.txt`), last = how.prompt === 'argument' ? [/^\s*-/.test(input) ? `Task: ${input}` : input] : how.plain && how.prompt === 'file' ? [asFile] : []
if (how.prompt === 'file' && !existsSync(asFile)) writeFileSync(asFile, input, { mode: 0o600 })
const child = spawn(cmd, [...first, ...argsFor({ agent: task.agent, how: task.how, mode: task.mode, session: run.session, resume: run.resume, file: asFile }), ...last], { cwd: task.cwd, env, detached: !win, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }), born = Date.now()
const kill = (name) => { if (win) spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'], { windowsHide: true }); else try { process.kill(-child.pid, name) } catch { /* gone */ } }
const MAX_LOG = 100 * 1024 * 1024, MAX_LINE = 16 * 1024 * 1024
const log = createWriteStream(file('log.jsonl'), { flags: 'a', mode: 0o600 })
let logged = 0, over = false
const note = (d, from) => {
  if (logged > MAX_LOG) return
  logged += d.length
  if (!log.write(d) && from) { from.pause(); log.once('drain', () => from.resume()) } // the agent waits while the disk is slow
  if (logged > MAX_LOG) log.write('\n[the log ends here: it is too large]\n')
}
note(`${JSON.stringify({ asked: input, at: Date.now() })}\n`)
let turn = { session: run.session, answer: '', now: null, step: null, ended: false, failed: null, refused: [] }, err = ''
child.stdin.on('error', () => {})
// The agent gets its instructions only once it is written down too. Until then it does nothing, and ends if this process does.
if (child.pid) processStarts([child.pid]).then((at) => {
  if (over) return
  if (!mine()) { kill('SIGKILL'); over = true; leave(); return }
  save('who.json', { runner: self, agent: { pid: child.pid, start: win ? born : at.get(child.pid) || null } })
  child.stdin.end(how.prompt === 'argument' || how.prompt === 'file' ? '' : input)
}).catch((e) => { kill('SIGKILL'); end('failed', `The task could not be written down: ${e.message}`) })
child.stderr.on('data', (d) => { note(d, child.stderr); err = (err + d).slice(-1500) })
let parts = [], size = 0
child.stdout.on('data', (d) => {
  note(d, child.stdout)
  let from = 0, at
  while ((at = d.indexOf(10, from)) >= 0) {
    if (size <= MAX_LINE) { parts.push(d.subarray(from, at)); const next = turnAfter(turn, task.agent, Buffer.concat(parts).toString('utf8'), task.how); if (next !== turn) { const named = next.session !== turn.session; turn = next; dirty = true; if (named && !over) put({}) } }
    parts = []; size = 0; from = at + 1
  }
  size += d.length - from
  if (size <= MAX_LINE) parts.push(d.subarray(from)); else parts = [] // a line this long is skipped, not kept
})
const put = (more) => {
  if (!mine()) { kill('SIGKILL'); over = true; leave(); return }
  run = { ...run, session: turn.session, now: turn.now, repeats: turn.step?.n || 0, ...more }
  run.turns = [...run.turns.slice(0, -1), { ...run.turns.at(-1), answer: turn.answer }]
  save('run.json', run); dirty = false
}
const timer = setInterval(() => {
  if (over) return
  if (dirty) put({})
  if (!stopped && existsSync(file('stop'))) { stopped = true; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 5000) }
}, 500)
const beats = setInterval(beat, 5000)
function end(state, error) {
  if (over) return
  over = true
  clearInterval(timer); clearInterval(beats); kill('SIGKILL') // nothing it started stays behind
  rmSync(file('stop'), { force: true })
  put({ state, error, now: null, refused: turn.refused, endedAt: Date.now() })
  log.end(`${JSON.stringify({ state, error, answered: turn.answer, at: Date.now() })}\n`, () => leave())
}
child.on('error', (e) => end('failed', `${task.agent} could not be started: ${e.message}`))
child.on('close', (code) => {
  if (how.plain && size && size <= MAX_LINE) turn = turnAfter(turn, task.agent, Buffer.concat(parts).toString('utf8'), task.how) // the last line may have no end
  if (stopped) end('stopped', null)
  else if (turn.failed || !(turn.ended || how.exitSays) || code !== 0) end('failed', how.why?.(`${turn.failed || ''}\n${err}`) || turn.failed || err.replace(/\u001b\[[0-9;]*m/g, '').trim().split('\n').pop()?.slice(0, 300) || `${task.agent} ended before it finished (code ${code})`)
  else end('done', null)
})
