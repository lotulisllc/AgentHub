// Swarm was called Agent Hub: what an older copy left on a computer goes on working.
import assert from 'node:assert/strict'
import { execFile, spawn } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dataDir } from '../collector/names.mjs'
import { link, linkOf } from '../collector/team.mjs'

const temp = (t) => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'swarm-'))); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })); return d }, path = (p) => fileURLToPath(new URL(p, import.meta.url))
const node = (args, env) => new Promise((r) => execFile(process.execPath, args, { env: { ...process.env, ...env } }, (e, out, err) => r({ code: e?.code || 0, out, err })))
test('a folder from before the new name stays in use where it is, also one that is a link', (t) => {
  const h = temp(t), old = join(h, '.agent-hub'), now = join(h, '.swarm'); assert.equal(dataDir(h), now); mkdirSync(now); assert.equal(dataDir(h), now); mkdirSync(old); assert.equal(dataDir(h), old, 'what is in it is not left behind for another program\'s .swarm'); assert.deepEqual(readdirSync(h).sort(), ['.agent-hub', '.swarm'])
  const g = temp(t); mkdirSync(join(g, 'disk')); symlinkSync(join(g, 'disk'), join(g, '.agent-hub'), process.platform === 'win32' ? 'junction' : 'dir'); assert.equal(dataDir(g), join(g, '.agent-hub')); const f = temp(t); writeFileSync(join(f, '.agent-hub'), ''); assert.equal(dataDir(f), join(f, '.swarm'))
})
test('settings given under the old names still count, the new ones first, and importing alone changes nothing', async (t) => {
  const h = temp(t); mkdirSync(join(h, '.agent-hub')); const r = await node(['--input-type=module', '-e', `await import(${JSON.stringify(pathToFileURL(path('../hub/config.mjs')).href)}); console.log(JSON.stringify([process.env.SWARM_PORT, process.env.SWARM_NAME, process.env.AGENT_HUB_PORT ?? null]))`], { HOME: h, USERPROFILE: h, AGENT_HUB_PORT: '4999', AGENT_HUB_NAME: 'old', SWARM_NAME: 'new' }); assert.deepEqual(JSON.parse(r.out), ['4999', 'new', null]); assert.deepEqual(readdirSync(h), ['.agent-hub'])
})
test('the old command and the old login item still work', async (t) => {
  const h = temp(t), env = { HOME: h, USERPROFILE: h, AGENT_HUB_CONFIG: join(h, 'none.json') }, r = await node([path('../bin/agent-hub.mjs'), 'help'], env); assert.equal(r.code, 0); assert.match(r.out, /^swarm \d/)
  const name = async () => (await node(['--input-type=module', '-e', `const c = await import(${JSON.stringify(pathToFileURL(path('../hub/config.mjs')).href)}); console.log(c.service(), c.service('two'))`], env)).out.trim(), dir = join(h, 'Library', 'LaunchAgents'); assert.equal(await name(), 'local.swarm local.swarm.hub.two')
  mkdirSync(dir, { recursive: true }); writeFileSync(join(dir, 'local.agent-hub.plist'), ''); assert.equal(await name(), 'local.agent-hub local.swarm.hub.two'); writeFileSync(join(dir, 'local.swarm.plist'), ''); assert.equal(await name(), 'local.swarm local.swarm.hub.two')
})
test('chats that were connected under the old name show as such, and connecting again leaves only the new one', async (t) => {
  const h = temp(t), said = [], tell = async (cmd, args) => { if (args[1] === 'get') return { ok: false, err: 'none' }; said.push(args.join(' ')); return { ok: true, err: '' } }, mcp = path('../collector/mcp.mjs')
  writeFileSync(join(h, '.claude.json'), JSON.stringify({ mcpServers: { 'agent-hub': { command: 'node', args: [mcp] } } })); mkdirSync(join(h, '.codex')); writeFileSync(join(h, '.codex', 'config.toml'), `[mcp_servers.agent-hub]\ncommand = "node"\nargs = [${JSON.stringify(mcp)}]\n`)
  const own = [process.env.CLAUDE_CONFIG_DIR, process.env.CODEX_HOME]; delete process.env.CLAUDE_CONFIG_DIR; delete process.env.CODEX_HOME
  try { for (const a of ['Claude', 'Codex']) { assert.equal(linkOf(h, a), 'old'); said.length = 0; await link(h, a, true, ['x'], tell); assert.match(said[0], /^mcp remove .*agent-hub$/); assert.match(said[1], /^mcp add .*swarm .*mcp\.mjs$/); assert.equal(said.length, 2) } } finally { if (own[0]) process.env.CLAUDE_CONFIG_DIR = own[0]; if (own[1]) process.env.CODEX_HOME = own[1] }
})
test('looking at the sample data changes nothing, and what waits there is told rightly', async (t) => {
  const h = temp(t); mkdirSync(join(h, '.agent-hub')); const c = spawn(process.execPath, ['hub/server.mjs'], { cwd: path('..'), env: { ...process.env, HOME: h, USERPROFILE: h, SWARM_CONFIG: 'examples/demo.json', SWARM_PORT: '0' }, stdio: ['ignore', 'pipe', 'inherit'] }), gone = new Promise((r) => c.on('exit', r)); t.after(() => { c.kill(); return gone })
  const port = await new Promise((r) => c.stdout.on('data', (d) => { const m = /localhost:(\d+)/.exec(d); if (m) r(m[1]) })), items = async () => (await (await fetch(`http://127.0.0.1:${port}/api/network`)).json()).queue.items
  let now; for (let i = 0; i < 200; i += 1) { now = await items(); if (/may be changing files/.test(now[0].why)) break; await new Promise((r) => setTimeout(r, 50)) } assert.deepEqual(now.map((x) => x.state), ['queued', 'queued', 'queued'], JSON.stringify(now.map((x) => x.why))); assert.deepEqual(readdirSync(h), ['.agent-hub'])
})
test('tools of somebody else that are also called swarm are left alone', async (t) => {
  const h = temp(t), said = [], tell = async (cmd, args) => { if (args[1] === 'get') return { ok: false, err: 'none' }; said.push(args.join(' ')); return { ok: true, err: '' } }, own = process.env.CLAUDE_CONFIG_DIR; delete process.env.CLAUDE_CONFIG_DIR
  writeFileSync(join(h, '.claude.json'), JSON.stringify({ mcpServers: { swarm: { command: 'npx', args: ['their-swarm'] } } })); try { assert.equal(linkOf(h, 'Claude'), 'off'); await assert.rejects(link(h, 'Claude', true, ['x'], tell), /not from here/); await link(h, 'Claude', false, ['x'], tell); assert.deepEqual(said, []) } finally { if (own) process.env.CLAUDE_CONFIG_DIR = own }
})
test('Codex settings are read in every way they can be written', (t) => {
  const h = temp(t), own = process.env.CODEX_HOME; delete process.env.CODEX_HOME; mkdirSync(join(h, '.codex')); const mcp = path('../collector/mcp.mjs'), mine = `command = "node"\nargs = [${JSON.stringify(mcp)}]\n`, is = async (text) => { writeFileSync(join(h, '.codex', 'config.toml'), text); try { await link(h, 'Codex', true, ['x'], async (cmd, args) => ({ ok: args[1] !== 'get' || /"mcp_servers"/.test(text), err: '' })); return linkOf(h, 'Codex') } catch (e) { return /not from here/.test(e.message) ? 'theirs' : e.message } }
  return (async () => { try {
    for (const head of ['[mcp_servers.swarm]', '[mcp_servers."swarm"] # mine', "  [ mcp_servers . 'swarm' ]"]) { assert.equal(await is(`${head}\n${mine}`), 'on', head); assert.equal(await is(`${head}\ncommand = "theirs"\n`), 'theirs', head) }
    assert.equal(await is(`[mcp_servers.swarm]\ncommand = "npx" # not 'it'\n# args = [${JSON.stringify(mcp)}]\n`), 'theirs', 'what is commented out does not count'); for (const text of ['[mcp_servers]\nswarm = { command = "theirs" }\n', 'mcp_servers = { swarm = { command = "theirs" } }\n', 'mcp_servers.swarm.command = "theirs"\n', '["mcp_servers".swarm]\ncommand = "theirs"\n']) assert.equal(await is(text), 'theirs', text); for (const text of ['', '# swarm\n[mcp_servers.swarms]\ncommand = "a"\n', '[projects."/code/swarm"]\ntrust_level = "trusted"\n']) assert.equal(await is(text), 'off', text)
  } finally { if (own) process.env.CODEX_HOME = own } })()
})
