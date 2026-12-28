// Finding a newer Swarm and getting it, with real copies of this folder: one that others clone from, and one that is somebody's own.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { back, look, newer, newsIn, put } from '../hub/update.mjs'

const top = fileURLToPath(new URL('..', import.meta.url)), wait = (ms) => new Promise((r) => setTimeout(r, ms))
const freePort = () => new Promise((r) => { const s = createServer().listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => r(port)) }) })
const git = (dir, ...a) => execFileSync('git', ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', '-c', 'core.autocrlf=false', ...a], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
const temp = () => realpathSync.native(mkdtempSync(join(tmpdir(), 'swarm-'))), gone = (d) => rmSync(d, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
/** Two folders: `from`, where versions are made, and `mine`, a clone of it. `whole`: with all of Swarm in it, otherwise only what says the version. */
function copies(dir, whole) {
  const from = join(dir, 'from'), mine = join(dir, 'mine'); mkdirSync(from)
  if (whole) for (const d of ['bin', 'hub', 'collector', 'windows', 'package.json']) cpSync(join(top, d), join(from, d), { recursive: true })
  const make = (version, more = {}, about = {}) => {
    const p = whole ? JSON.parse(readFileSync(join(from, 'package.json'), 'utf8')) : { type: 'module' }
    for (const [k, v] of Object.entries({ 'package.json': JSON.stringify({ ...p, version, ...about }), 'CHANGELOG.md': `# New\n\n## ${version} (today)\n\n- **Better** in ${version}. [More](README.md#x)\n\n## 1.0.0 (long ago)\n\n- Old\n`, ...more })) { mkdirSync(dirname(join(from, k)), { recursive: true }); writeFileSync(join(from, k), v) }
    git(from, 'add', '-A'); git(from, 'commit', '-q', '-m', version); return git(from, 'rev-parse', 'HEAD')
  }
  git(from, 'init', '-q', '-b', 'main'); const first = make('1.0.0'); execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', from, mine], { stdio: 'ignore' }); return { from, mine, make, first }
}
test('versions are compared as numbers, and only what is new is told', () => {
  assert.deepEqual([newer('0.10.0', '0.9.9'), newer('0.9.9', '0.10.0'), newer('1.0.0', '1.0.0'), newer('1.0.0-b', '0.1.0'), newer(null, '1.0.0'), newer('2.0.0', undefined)], [true, false, false, false, false, false])
  assert.deepEqual(newsIn('# New\nwords\n## 0.3.0 (x)\n\n- **A** `b` [c](d). [More](README.md#e)\n- F\n\n## 0.2.0 (y)\n- G\n## 0.1.0\n- H', '0.1.0'), [{ version: '0.3.0', lines: ['A b c.', 'F'] }, { version: '0.2.0', lines: ['G'] }]); assert.deepEqual(newsIn('', '0.1.0'), [])
})
test('a newer version is found, and nobody\'s own work is touched', async (t) => {
  const dir = temp(); t.after(() => gone(dir)); const { mine, make, first } = copies(dir), at = (o) => look({ folder: mine, now: '1.0.0', ...o }), head = () => git(mine, 'rev-parse', 'HEAD')
  assert.equal((await at()).latest, '1.0.0'); const sha = make('1.1.0', { a: '1' }), found = await at(); assert.deepEqual(found, { latest: '1.1.0', sha, from: first, branch: 'main', news: [{ version: '1.1.0', lines: ['Better in 1.1.0.'] }], stop: null }); assert.equal(head(), first, 'it only looked')
  writeFileSync(join(mine, 'a'), 'mine'); assert.equal((await at()).stop, null); await assert.rejects(put(sha, mine), /could not be put in place/); assert.deepEqual([readFileSync(join(mine, 'a'), 'utf8'), head()], ['mine', first], 'a file of the person\'s in the way stops it'); rmSync(join(mine, 'a'))
  const log = readFileSync(join(mine, 'CHANGELOG.md')); writeFileSync(join(mine, 'CHANGELOG.md'), 'mine'); assert.match((await at()).stop, /were changed in its folder/); writeFileSync(join(mine, 'CHANGELOG.md'), log)
  await put(sha, mine); assert.equal(head(), sha); writeFileSync(join(mine, 'c'), 'c'); git(mine, 'add', 'c'); git(mine, 'commit', '-q', '-m', 'c'); await assert.rejects(back(first, sha, 'main', mine), /meanwhile/); assert.ok(existsSync(join(mine, 'c'))); git(mine, 'reset', '-q', '--hard', sha); git(mine, 'checkout', '-q', '-b', 'side'); await assert.rejects(back(first, sha, 'main', mine), /meanwhile/); git(mine, 'checkout', '-q', 'main'); git(mine, 'branch', '-D', 'side'); writeFileSync(join(mine, 'a'), 'edited'); await assert.rejects(back(first, sha, 'main', mine)); assert.deepEqual([readFileSync(join(mine, 'a'), 'utf8'), head()], ['edited', sha], 'an edit made meanwhile stays'); git(mine, 'checkout', '-q', '--', 'a'); await back(first, sha, 'main', mine); assert.equal(git(mine, 'status', '--porcelain'), ''); assert.equal(head(), first); assert.equal(existsSync(join(mine, 'a')), false)
  writeFileSync(join(mine, '.git', 'info', 'exclude'), 'own.json\n'); writeFileSync(join(mine, 'own.json'), 'secret'); const over = make('1.1.5', { 'own.json': 'theirs' }); assert.equal((await at()).sha, over); await assert.rejects(put(over, mine), /could not be put in place/); assert.deepEqual([readFileSync(join(mine, 'own.json'), 'utf8'), head()], ['secret', first], 'nor is one that git ignores'); rmSync(join(mine, 'own.json'))
  make('1.2.0', {}, { engines: { node: '>=99' } }); assert.match((await at()).stop, /needs Node 99/); assert.equal((await at({ sha })).latest, '1.1.0', 'the very version that was shown'); await assert.rejects(at({ sha: 'f'.repeat(40) }), /not known here/); await assert.rejects(at({ sha: '--output=x' }), /not known here/)
  make('1.3.0', {}, { engines: { node: '>=20' } }); writeFileSync(join(mine, 'b'), '1'); git(mine, 'add', 'b'); git(mine, 'commit', '-q', '-m', 'own'); assert.match((await at()).stop, /commits of its own/)
  git(mine, 'checkout', '-q', '-b', 'other'); await assert.rejects(at(), /does not come from anywhere/); const plain = join(dir, 'plain'); mkdirSync(plain); await assert.rejects(look({ folder: plain }), /not made with "git clone"/); gone(join(dir, 'from')); git(mine, 'checkout', '-q', 'main'); await assert.rejects(at(), /could not be reached/)
})
test('a hub is updated from its page and from a terminal, and the old version comes back when the new one does not start', async (t) => {
  const dir = temp(), { mine, make, from } = copies(dir, true), port = await freePort(), cfg = join(dir, 'machines.json'), server = readFileSync(join(from, 'hub', 'server.mjs'), 'utf8'); writeFileSync(cfg, JSON.stringify({ port, alerts: false, search: false, machines: [] }))
  const env = { ...process.env, HOME: dir, USERPROFILE: dir, SWARM_CONFIG: cfg, SWARM_VSCODE: '', SWARM_CURSOR: '' }; for (const k of ['SWARM_PORT', 'SWARM_NAME']) delete env[k]
  const cli = (...a) => new Promise((r) => { const c = spawn(process.execPath, [join(mine, 'bin', 'swarm.mjs'), ...a], { env, cwd: dir }); let out = ''; c.stdout.on('data', (d) => { out += d }); c.stderr.on('data', (d) => { out += d }); c.on('close', (code) => r({ code, out })) })
  t.after(async () => { await cli('quit'); await wait(300); gone(dir) })
  const url = `http://127.0.0.1:${port}`, get = async (p) => (await fetch(url + p)).json(), about = async () => { try { return await get('/config') } catch { return null } }, ask = async (body) => (await fetch(`${url}/api/do`, { method: 'POST', headers: { 'content-type': 'application/json', origin: url }, body: JSON.stringify(body) })).json()
  const until = async (f, why) => { for (let i = 0; i < 400; i += 1) { const v = await f().catch(() => null); if (v) return v; await wait(100) } assert.fail(why) }
  assert.equal((await cli('--no-open')).code, 0); const one = await about(); assert.equal(one.version, '1.0.0'); assert.match((await cli('update')).out, /1\.0\.0 is the newest/); assert.equal((await about()).pid, one.pid, 'nothing new, nothing restarted')
  // From the page.
  const sha = make('1.1.0'); assert.equal((await get('/api/network')).update.latest, null); assert.equal((await ask({ do: 'newest' })).error, null); const u = (await get('/api/network')).update; assert.deepEqual([u.on, u.latest, u.sha, u.stop, u.news[0].lines], [true, '1.1.0', sha, null, ['Better in 1.1.0.']])
  assert.match((await ask({ do: 'update', id: 'f'.repeat(40) })).error, /another version/); assert.equal((await ask({ do: 'update', id: sha })).error, null)
  const two = await until(async () => { const a = await about(); return a?.version === '1.1.0' && a }, 'the page\'s button brings the new version'); assert.notEqual(two.pid, one.pid); const did = await until(async () => { const v = (await get('/api/network')).update; return v.did && v }, 'it is noted'); assert.deepEqual([did.latest, did.did.from, did.did.to, did.did.error], [null, '1.0.0', '1.1.0', null])
  await until(async () => !readdirSync(join(dir, '.swarm')).some((f) => f.endsWith('.lock')), 'the update ends')
  // A version that does not start.
  make('1.2.0', { 'hub/server.mjs': 'throw new Error("a broken version")\n' }); const b = await cli('update'); assert.equal(b.code, 1); assert.match(b.out, /1\.2\.0 did not start, so 1\.1\.0 is back\. What went wrong: a broken version/); assert.equal((await about()).pid, two.pid, 'the hub was not stopped for it')
  // One that works beside the hub, and hangs in its place.
  make('1.2.1', { 'hub/server.mjs': `if (process.env.SWARM_PORT !== '0') { const { createServer } = await import('node:http'); createServer(() => {}).listen(${port}, '127.0.0.1'); await new Promise(() => {}) }\n${server.replace(/^#!.*\n/, '')}` }); const c = await cli('update'); assert.equal(c.code, 1); assert.match(c.out, /1\.2\.1 did not start, so 1\.1\.0 is back/); assert.equal((await about()).version, '1.1.0')
  // And one that answers first, and hangs then.
  make('1.2.2', { 'hub/server.mjs': `${server}\nif (process.env.SWARM_PORT !== '0') setTimeout(() => { for (;;); }, 1000)\n` }); const h = await cli('update'); assert.equal(h.code, 1); assert.match(h.out, /1\.2\.2 did not start, so 1\.1\.0 is back/); assert.equal((await about()).version, '1.1.0'); assert.equal(git(mine, 'rev-parse', 'HEAD'), sha); assert.match((await get('/api/network')).update.did.error, /1\.1\.0 is back/)
  // The next one is well again. Then the daily look is switched off, and stays so.
  make('1.3.0', { 'hub/server.mjs': server }); assert.match((await cli('update', '--check')).out, /1\.3\.0 is there/); assert.equal((await about()).version, '1.1.0'); const d = await cli('update'); assert.equal(d.code, 0, d.out); assert.equal((await about()).version, '1.3.0')
  assert.equal((await ask({ do: 'updates', options: 'off' })).error, null); assert.equal(JSON.parse(readFileSync(cfg, 'utf8')).updates, false); assert.equal((await get('/api/network')).update.on, false); await ask({ do: 'updates', options: 'on' }); assert.equal('updates' in JSON.parse(readFileSync(cfg, 'utf8')), false)
  // Its files were brought up to date by hand, and the hub still runs with the old ones.
  const four = make('1.4.0'); await ask({ do: 'newest' }); git(mine, 'pull', '-q', '--ff-only'); assert.equal((await about()).version, '1.3.0'); assert.equal((await ask({ do: 'update', id: four })).error, null); await until(async () => (await about())?.version === '1.4.0', 'the button also helps then')
  // What stops it only later is told on the page too.
  const five = make('1.5.0'); await ask({ do: 'newest' }); writeFileSync(join(mine, 'CHANGELOG.md'), 'mine'); assert.equal((await ask({ do: 'update', id: five })).error, null); await until(async () => /were changed in its folder/.test((await get('/api/network')).update.did.error), 'the page is told why'); assert.equal((await about()).version, '1.4.0'); git(mine, 'checkout', '-q', '--', 'CHANGELOG.md')
  const last = (await about()).pid; assert.equal((await cli('restart')).code, 0); assert.notEqual((await about()).pid, last)
})
