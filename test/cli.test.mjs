// The swarm command, against a real hub over a made-up collector.
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { delimiter, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const bin = fileURLToPath(new URL('../bin/swarm.mjs', import.meta.url)), wait = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
async function setup(t, { busy = false, canStart = ['Claude'], report = {} } = {}) {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'swarm-'))), work = join(dir, 'app'), port = await freePort(), cfg = join(dir, 'machines.json'), got = join(dir, 'got'), told = join(dir, 'told')
  mkdirSync(join(work, 'src'), { recursive: true })
  // Says hello, then its readings; a started task is done at once and answers with what it was given.
  const script = join(dir, 'collector.cjs')
  writeFileSync(script, `const fs=require('fs'),say=o=>process.stdout.write(JSON.stringify(o)+'\\n'),work=${JSON.stringify(work)};
if(process.argv.includes('--doctor')){say({type:'doctor',host:'h',node:'22.0.0',canStart:true,agents:[{name:'Claude',signedIn:true}],problems:[],...${JSON.stringify(report)}});process.exit()}
const d=(source,items)=>say({type:'data',source,data:{items,problems:[]}});
say({type:'hello',host:'h',agents:['Claude'],canStart:${JSON.stringify(canStart)},limits:{tasks:60000,claude:60000,codex:60000,git:60000,usage:60000}});d('tasks',[]);d('codex',[]);d('usage',[{agent:'Claude',at:Date.now(),limits:[{name:'week',used:42,resets:Date.now()+9e7}]}]);
d('claude',${busy}?[{agent:'Claude',id:'x',title:'Other \\u001b[31mwork',cwd:work,state:'working',at:Date.now()}]:[]);
d('git',[{repo:work,id:'r',name:'app',branches:[],trees:[{path:work,branch:'main',changed:0,ahead:0}]}]);
setInterval(()=>say({type:'beat'}),1000);let w='';process.stdin.on('end',()=>process.exit()).on('data',c=>{w+=c;const l=w.split('\\n');w=l.pop();for(const x of l){const m=JSON.parse(x);fs.writeFileSync(${JSON.stringify(got)},x);say({type:'reply',req:m.req,error:null});
const bad=m.prompt==='break';d('tasks',[{id:m.id,agent:'Claude',cwd:m.cwd,mode:m.mode||'read',title:'T',verdict:m.do==='review'?(m.scope==='all'?'changes needed':'ready'):null,state:bad?'failed':'done',error:bad?'it broke':null,refused:[],turns:[{prompt:m.prompt||'',answer:'answer to '+m.prompt}],at:Date.now()}])}})`)
  writeFileSync(cfg, JSON.stringify({ port, alerts: false, search: false, alertCommand: [process.execPath, '-e', `require('fs').appendFileSync(${JSON.stringify(told)},process.argv.slice(1).join('|')+'\\n')`], machines: [{ id: 'm', name: 'Mac', type: 'command', command: [process.execPath, script] }] }))
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, SWARM_CONFIG: cfg }; delete env.SWARM_PORT
  const cli = (args, { cwd = work, input = '', more = {} } = {}) => new Promise((r) => {
    const c = spawn(process.execPath, [bin, ...args], { cwd, env: { ...env, ...more } }); let out = '', err = ''
    c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d }); c.stdin.end(input); c.on('close', (code) => { const log = join(dir, '.swarm/hub.log'); r({ code, out, err: /stopped answering/.test(err) ? `${err}The hub's log: ${existsSync(log) ? readFileSync(log, 'utf8') : 'none'}` : err }) })
  })
  const ends = [['quit']] // every hub this test starts
  t.after(async () => { for (const e of ends) await cli(e); await wait(100); rmSync(dir, { recursive: true, force: true, maxRetries: 5 }) })
  return { dir, work, port, cfg, cli, told, ends, got: () => JSON.parse(readFileSync(got, 'utf8')) }
}
test('start, status, doctor and quit', async (t) => {
  const s = await setup(t, { busy: true })
  assert.match((await s.cli(['status'])).err, /not running/); assert.equal((await s.cli(['quit'])).code, 0)
  const a = await s.cli(['--no-open']); assert.equal(a.code, 0, a.err); assert.match(a.out, new RegExp(`localhost:${s.port}`))
  const pid = async () => (await (await fetch(`http://127.0.0.1:${s.port}/config`)).json()).pid, first = await pid()
  await s.cli(['open', '--no-open']); assert.equal(await pid(), first) // one hub, not two
  let st; for (let i = 0; i < 40; i += 1) { st = await s.cli(['status']); if (/Working \(1\)/.test(st.out)) break; await wait(100) }
  assert.match(st.out, /Mac +online +1 open session/); assert.match(st.out, /Other +\[31mwork/); assert.ok(!st.out.includes('\u001b')) // it cannot steer the terminal
  assert.equal(JSON.parse((await s.cli(['status', '--json'])).out).computers[0].online, true)
  const d = await s.cli(['doctor']); assert.equal(d.code, 0, d.out + d.err); assert.match(d.out, /Everything works/)
  assert.equal((await s.cli(['quit'])).code, 0); await assert.rejects(pid())
})
test('run finds the folder, reads by default, and waits for the answer', async (t) => {
  const s = await setup(t)
  const a = await s.cli(['run', 'mac', 'claude', 'do it', '--in', 'app', '--wait']); assert.equal(a.code, 0, a.err); assert.equal(a.out.trim(), 'answer to do it')
  assert.deepEqual([s.got().cwd, s.got().mode, s.got().agent], [s.work, 'read', 'Claude'])
  const b = await s.cli(['run', 'm', 'Claude', '-', '--in', join(s.work, 'src'), '--edit'], { input: 'from a pipe' }); assert.equal(b.code, 0, b.err); assert.deepEqual([s.got().prompt, s.got().mode, s.got().cwd], ['from a pipe', 'edit', s.work])
  const c = await s.cli(['run', 'm', 'claude', 'break', '--in', 'app', '--wait']); assert.equal(c.code, 1); assert.match(c.err, /it broke/)
  for (const [args, why] of [[['run', 'm', 'claude', 'x'], /which project/], [['run', 'm', 'claude', 'x', '--in', 'none'], /No project called/], [['run', 'm', 'claude', 'x', '--in', '/none'], /does not know/], [['run', 'm', 'gemini', 'x', '--in', 'app'], /cannot be started/],
    [['run', 'pc', 'claude', 'x'], /no computer called/], [['run', 'm', 'claude', 'fix', 'it'], /quotes/], [['status', '--edit'], /no meaning/], [['nothing'], /no command/]]) { const r = await s.cli(args); assert.equal(r.code, 1); assert.match(r.err, why); assert.doesNotMatch(r.err, /\n +at /) }
})
test('review and usage from a terminal', async (t) => {
  const s = await setup(t), go = (...more) => s.cli(['review', 'm', ...more, '--in', 'app'])
  const a = await go('all', '--wait'); assert.equal(a.code, 1, 'changes are needed'); assert.match(a.out, /answer to/); assert.deepEqual([s.got().do, s.got().scope, s.got().cwd], ['review', 'all', s.work])
  const b = await go('claude', '--uncommitted', '--wait'); assert.equal(b.code, 0, b.err); assert.equal(s.got().scope, 'uncommitted'); assert.equal((await go('claude')).code, 0); assert.match((await go('gemini')).err, /cannot be started/)
  assert.match((await s.cli(['review'])).err, /Use: swarm review/); const u = await s.cli(['usage']); assert.match(u.out, /Claude +week +42% used, starts again in 1 d/); assert.equal(JSON.parse((await s.cli(['usage', '--json'])).out).limits[0].used, 42)
})
test('run will not let a second agent change files in one folder unless told to', async (t) => {
  const s = await setup(t, { busy: true }), go = (...more) => s.cli(['run', 'm', 'claude', 'x', '--in', 'app', ...more])
  const no = await go('--edit'); assert.equal(no.code, 1); assert.match(no.err, /Not started: Claude \(Other/); assert.ok(!existsSync(join(s.dir, 'got')))
  assert.equal((await go()).code, 0); assert.equal((await go('--edit', '--anyway')).code, 0)
})
test('a computer that does not allow starting says so, and another program on the port is left alone', async (t) => {
  const s = await setup(t, { canStart: null }); assert.match((await s.cli(['run', 'm', 'claude', 'x', '--in', 'app'])).err, /allowStart/); await s.cli(['quit'])
  const other = createServer((q, r) => r.end('hello')); await new Promise((r) => other.listen(s.port, '127.0.0.1', r)); t.after(() => other.close())
  assert.match((await s.cli(['quit'])).err, /Something else/); assert.match((await s.cli(['--no-open'])).err, /Something else/)
})
test('a title with odd characters is told about and does not end the hub', async (t) => {
  const s = await setup(t), f = join(s.dir, 'collector.cjs') // two agents begin to work in one folder after the first reading
  writeFileSync(f, readFileSync(f, 'utf8') + `;const a=(id,cwd)=>({agent:'Claude',id,title:id,cwd,state:'working',at:Date.now()});setTimeout(()=>d('claude',[{...a('x','/one'),title:'odd\\u0000 name',repeats:9}]),6000)`)
  await s.cli(['--no-open']); for (let i = 0; i < 220 && !existsSync(s.told); i += 1) await wait(100)
  assert.equal(readFileSync(s.told, 'utf8'), 'Swarm: looping|odd  name on Mac\n'); assert.match((await s.cli(['status'])).out, /looping/)
})
test('settings are found from any folder, and a hub with other settings is left alone', async (t) => {
  const s = await setup(t); assert.equal((await s.cli(['--no-open'], { cwd: s.dir, more: { SWARM_CONFIG: './machines.json' } })).code, 0)
  let r; for (let i = 0; i < 40; i += 1) { r = await s.cli(['status']); if (/Mac +online/.test(r.out)) break; await wait(100) } assert.match(r.out, /Mac +online/)
  const two = join(s.dir, 'two.json'); writeFileSync(two, readFileSync(s.cfg)); assert.match((await s.cli(['quit'], { more: { SWARM_CONFIG: two } })).err, /other settings/); assert.equal((await s.cli(['status'])).code, 0)
})
test('the four ways: asks for one, opens it, and remembers only what worked', { skip: process.platform === 'win32' }, async (t) => {
  const s = await setup(t), tools = join(s.dir, 'tools'), did = join(s.dir, 'did'), said = () => existsSync(did) ? readFileSync(did, 'utf8') : ''; mkdirSync(tools)
  // Made-up programs: an editor that keeps what it is told, and what opens a browser.
  writeFileSync(join(tools, 'editor'), `#!/bin/sh\necho "editor $*" >> "${did}"\n[ "$1" = --list-extensions ] && [ -f "${s.dir}/mute" ] && exit 1\n[ "$1" = --list-extensions ] && [ -f "${s.dir}/has" ] && echo swarm-for-agents.swarm-for-agents\n[ "$1" = --list-extensions ] && [ -f "${s.dir}/old" ] && echo agent-hub.agent-hub\n[ "$1" = --uninstall-extension ] && { [ -f "${s.dir}/stuck" ] && exit 1; rm "${s.dir}/old"; }\n[ "$1" = --install-extension ] && cp "$2" "${s.dir}/got.vsix" && touch "${s.dir}/has"\nexit 0\n`, { mode: 0o755 })
  for (const n of ['open', 'google-chrome', 'xdg-open']) writeFileSync(join(tools, n), `#!/bin/sh\necho "browser $*" >> "${did}"\n`, { mode: 0o755 })
  const more = { PATH: `${tools}${delimiter}${process.env.PATH}`, SWARM_VSCODE: join(tools, 'editor'), SWARM_CURSOR: '' }
  assert.match((await s.cli([], { more })).out, /To see it: swarm app/); assert.equal(said(), '')
  const none = await s.cli(['cursor'], { more }); assert.equal(none.code, 1); assert.match(none.err, /Cursor was not found/); assert.ok(!existsSync(join(s.dir, '.swarm/window')))
  const a = await s.cli(['vscode'], { more }); assert.equal(a.code, 0, a.err); assert.match(said(), /--install-extension .*\.vsix --force\neditor --open-url vscode:\/\/swarm-for-agents\.swarm-for-agents\/open/)
  writeFileSync(did, ''); assert.equal((await s.cli([], { more })).code, 0); assert.match(said(), /--open-url/); assert.doesNotMatch(said(), /--install/) // the same way again, and nothing to renew
  writeFileSync(join(s.dir, 'mute'), ''); assert.match((await s.cli(['vscode'], { more })).err, /did not say which/); rmSync(join(s.dir, 'mute')); for (const f of ['old', 'stuck']) writeFileSync(join(s.dir, f), ''); const b = await s.cli(['vscode'], { more }); assert.equal(b.code, 1); assert.match(b.err, /under its old name/); rmSync(join(s.dir, 'stuck')); assert.equal((await s.cli(['vscode'], { more })).code, 0); assert.ok(!existsSync(join(s.dir, 'old')), 'taken out later, although the new one was there already')
  await s.cli(['chrome'], { more }); writeFileSync(did, ''); await s.cli([], { more }); for (let i = 0; i < 40 && !said(); i += 1) await wait(50); assert.match(said(), new RegExp(`browser .*localhost:${s.port}`))
})
test('a browser that gives up is not remembered', { skip: process.platform !== 'linux' }, async (t) => {
  const s = await setup(t), tools = join(s.dir, 'tools'), at = join(s.dir, '.swarm/window'); mkdirSync(tools)
  const put = (n, code) => writeFileSync(join(tools, n), `#!/bin/sh\nexit ${code}\n`, { mode: 0o755 }), more = { PATH: `${tools}${delimiter}${process.env.PATH}` }
  for (const n of ['google-chrome', 'chromium', 'chromium-browser', 'microsoft-edge', 'xdg-open']) put(n, 1)
  for (const w of ['chrome', 'app']) { const a = await s.cli([w], { more }); assert.equal(a.code, 1); assert.ok(!existsSync(at)) }
  put('xdg-open', 0); assert.equal((await s.cli(['chrome'], { more })).code, 0); assert.equal(readFileSync(at, 'utf8'), 'chrome')
})
test('on Windows an editor in a folder with spaces is one word', async () => {
  const { shellLine } = await import('../windows/editor.mjs')
  assert.deepEqual(shellLine('C:\\Program Files\\Code\\code.cmd', ['--install-extension', 'C:\\a b\\x.vsix']), ['/d', '/s', '/c', '""C:\\Program Files\\Code\\code.cmd" "--install-extension" "C:\\a b\\x.vsix""'])
})
test('the extension starts the hub, shows its page and passes on only what the page may ask', { skip: process.platform === 'win32' }, async (t) => {
  const s = await setup(t), { pack } = await import('../windows/editor.mjs'), at = join(s.dir, 'ext'); mkdirSync(at)
  // Unpacks what is really installed. The files are stored as they are, so they can be cut out.
  const z = pack(s.cfg); for (let i = 0; z.readUInt32LE(i) === 0x04034b50;) { const size = z.readUInt32LE(i + 18), n = z.readUInt16LE(i + 26), name = z.toString('utf8', i + 30, i + 30 + n), body = z.subarray(i + 30 + n, i + 30 + n + size); if (name.startsWith('extension/')) writeFileSync(join(at, name.slice(10)), body); i += 30 + n + size }
  const script = `const M=require('module'),load=M._load;let open,got;const sent=[],wv={cspSource:'vscode:',asWebviewUri:(u)=>'res:'+u,postMessage:(m)=>sent.push(m),onDidReceiveMessage:(f)=>{got=f}},gone=[];
const panel={webview:wv,onDidDispose:(f)=>gone.push(f),reveal(){}},no={dispose(){}};
const vs={Uri:{file:(p)=>p},ViewColumn:{Active:1},StatusBarAlignment:{Left:1},window:{createWebviewPanel:()=>panel,createStatusBarItem:()=>({show(){}}),registerUriHandler:()=>no,registerWebviewPanelSerializer:()=>no,showErrorMessage:(m)=>console.log('ERROR '+m)},commands:{registerCommand:(n,f)=>{open=f;return no}}};
M._load=(n,...a)=>n==='vscode'?vs:load(n,...a);require(${JSON.stringify(join(at, 'extension.js'))}).activate({subscriptions:[]});
const until=async(f)=>{for(let i=0;i<200&&!f();i++)await new Promise(r=>setTimeout(r,50));return f()};
(async()=>{await open();const html=wv.html;got({type:'listen'});got({type:'config',id:1});await until(()=>sent.some(m=>m.type==='event'&&JSON.parse(m.data).online));got({type:'do',id:2,body:{do:'start',machine:'m',id:'x',agent:'Claude',cwd:'/',mode:'read',prompt:'hi'}});got({type:'other',id:3,url:'http://example.com'});
await until(()=>sent.filter(m=>m.type==='answer').length===2);
console.log(JSON.stringify({html,answers:sent.filter(m=>m.type==='answer'),events:sent.filter(m=>m.type==='event').length}));process.exit()})()`
  const r = await new Promise((ok) => { const c = spawn(process.execPath, ['-e', script], { env: { ...process.env, HOME: s.dir, SWARM_NAME: 'other', SWARM_PORT: '1' } }); let out = '', err = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { err += d }); c.on('close', () => ok({ out, err })) })
  const o = JSON.parse(r.out || assert.fail(r.err)), by = (id) => o.answers.find((x) => x.id === id)
  assert.match(o.html, /Content-Security-Policy" content="default-src 'none'; script-src 'nonce-/); assert.match(o.html, /src="res:.*app\.mjs"/); assert.doesNotMatch(o.html, /="\/(app\.mjs|style\.css)"/)
  assert.equal(by(1).body.app, 'swarm'); assert.equal(by(1).body.hub, ''); // whatever hub the editor itself was started for
  assert.equal(by(2).body.error, null); assert.equal(by(3), undefined); assert.ok(o.events > 0)
})
test('the Mac app is built once, and again only when it changed', { skip: process.platform !== 'darwin' || spawnSync('xcrun', ['--find', 'swiftc']).status !== 0 }, async (t) => {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'swarm-app-'))); t.after(() => rmSync(dir, { recursive: true, force: true }))
  process.env.SWARM_APPS = dir; t.after(() => { delete process.env.SWARM_APPS })
  const { buildMac } = await import('../windows/app.mjs'); await buildMac()
  const main = join(dir, 'Swarm.app/Contents/MacOS/Swarm'), made = statSync(main).mtimeMs
  assert.equal(spawnSync('codesign', ['--verify', '--strict', join(dir, 'Swarm.app')]).status, 0)
  await buildMac(); assert.equal(statSync(main).mtimeMs, made)
})
test('add checks a computer over ssh, saves it and restarts the hub', { skip: process.platform === 'win32' }, async (t) => {
  const s = await setup(t), tools = join(s.dir, 'tools'), hub = join(s.dir, "o'hub"); mkdirSync(tools); mkdirSync(join(hub, 'collector'), { recursive: true })
  // A made-up ssh: runs the command here, or says what a real one says.
  writeFileSync(join(tools, 'ssh'), '#!/bin/sh\nwhile [ "$1" != "--" ]; do shift; done\n[ "$2" = locked ] && { echo "me@locked: Permission denied (publickey)." >&2; exit 255; }\nexec sh -c "$3"\n', { mode: 0o755 })
  writeFileSync(join(hub, 'collector/collect.mjs'), readFileSync(join(s.dir, 'collector.cjs'), 'utf8').replace("const fs=require('fs'),", "import fs from 'fs';const "))
  const more = { PATH: `${tools}${delimiter}${process.env.PATH}` }, before = readFileSync(s.cfg, 'utf8')
  assert.match((await s.cli(['add', 'locked'], { more })).err, /ssh-copy-id locked/)
  const far = await s.cli(['--hub', 'far', '--name', 'Office', 'add', 'air'], { more }); assert.match(far.err, /swarm --hub far add air --at/)
  assert.match((await s.cli(['add', 'air'], { more })).err, /not on it\nCopy it there/); assert.match((await s.cli(['add', '-oProxyCommand=x'], { more })).err, /no meaning|Unknown option/); assert.equal(readFileSync(s.cfg, 'utf8'), before)
  await Promise.all(['one', 'two'].map((h) => s.cli(['add', h, '--at', hub], { more }))); let all = JSON.parse(readFileSync(s.cfg, 'utf8')); assert.ok(all.machines.length >= 2 && all.machines.length <= 3); assert.ok(!existsSync(`${s.cfg}.new`)); writeFileSync(s.cfg, before)
  await s.cli(['--no-open'], { more }); const a = await s.cli(['add', 'me@air', '--name', 'My Air', '--at', hub], { more }); assert.equal(a.code, 0, a.err)
  const m = JSON.parse(readFileSync(s.cfg, 'utf8')).machines; assert.deepEqual([m.length, m[1].id, m[1].host], [2, 'my-air', 'me@air'])
  let st; for (let i = 0; i < 50; i += 1) { st = await s.cli(['status'], { more }); if (/My Air +online/.test(st.out)) break; await wait(100) } assert.match(st.out, /My Air +online/)
  assert.match((await s.cli(['add', 'me@air'], { more })).err, /already/)
})
test('a separate hub has its own computers, page and log, and stops alone', async (t) => {
  const s = await setup(t); await s.cli(['--no-open']); const main = await s.cli(['status', '--json']), at = join(s.dir, '.swarm/hubs/work'); assert.equal(main.code, 0)
  const typo = await s.cli(['--hub', 'work', 'status']); assert.equal(typo.code, 1); assert.match(typo.err, /no hub called "work"/); assert.ok(!existsSync(at)) // looking makes nothing
  for (const bad of ['../x', 'A b', '-x']) assert.match((await s.cli(['--hub', bad])).err, /small letters/)
  s.ends.push(['--hub', 'work', 'quit'])
  const made = await s.cli(['--hub', 'work', '--no-open']); assert.equal(made.code, 0, made.err); assert.match(made.out, /was made/); const port = Number(/localhost:(\d+)/.exec(made.out)[1]); assert.notEqual(port, s.port)
  const conf = await (await fetch(`http://127.0.0.1:${port}/config`)).json(); assert.equal(conf.hub, 'work'); assert.deepEqual(await (await fetch(`http://127.0.0.1:${port}/api/state`)).json(), []); assert.ok(existsSync(join(at, 'hub.log')))
  assert.doesNotMatch((await s.cli(['--hub=work', '--no-open'])).out, /was made/); assert.match((await s.cli(['--hub', 'work', 'status'])).out, /No computers yet/)
  const list = await s.cli(['hubs']); assert.match(list.out, new RegExp(`main hub +running +http://localhost:${s.port} +Mac`)); assert.match(list.out, new RegExp(`work +running +http://localhost:${port} +no computers yet`))
  const base = `http://127.0.0.1:${s.port}`, ask = async (b) => (await fetch(`${base}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin: base }, body: JSON.stringify(b) })).json()
  assert.deepEqual((await ask({ do: 'hubs' })).hubs.map((h) => [h.name, h.running, h.here]), [['', true, true], ['work', true, false]]); assert.match((await ask({ do: 'hub', name: '../x' })).error, /small letters/)
  s.ends.push(...['a', 'b', 'c'].map((n) => ['--hub', n, 'quit'])); const three = await Promise.all(['a', 'b', 'c'].map((n) => s.cli(['--hub', n, '--no-open']))) // made at the same moment
  assert.deepEqual(three.map((r) => r.code), [0, 0, 0], three.map((r) => r.err).join()); assert.equal(new Set(three.map((r) => /localhost:(\d+)/.exec(r.out)[1])).size, 3)
  assert.equal((await s.cli(['--hub', 'work', 'quit'])).code, 0); assert.equal((await s.cli(['status'])).code, 0); await assert.rejects(fetch(`http://127.0.0.1:${port}/config`))
  const again = await ask({ do: 'hub', name: 'work' }); assert.equal(again.error, null); assert.equal(again.hubs.find((h) => h.name === 'work').running, true) // started from the page
})
