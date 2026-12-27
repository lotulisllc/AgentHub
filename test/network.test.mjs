// Finding computers, connecting them from the page, and their health.
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { healthReader } from '../collector/sources/health.mjs'
import { cards, health, stations } from '../hub/cards.mjs'
import { checked } from '../hub/check.mjs'
import { answers, finder, gather, heard, kind, neighbours, question, ranges, sshSettings } from '../hub/network.mjs'

const temp = (t) => { const d = realpathSync.native(mkdtempSync(join(tmpdir(), 'agent-hub-net-'))); t.after(() => rmSync(d, { recursive: true, force: true, maxRetries: 5 })); return d }

test('only real private networks are scanned, and only part of a very large one', () => {
  const a = (address, bits, internal = false) => [{ address, cidr: `${address}/${bits}`, internal }]
  const r = ranges({ lo: a('127.0.0.1', 8, true), en0: a('172.16.4.34', 22), eth1: a('10.20.30.40', 8), docker0: a('172.17.0.1', 16), utun3: a('10.9.0.2', 24), en5: a('8.8.8.8', 24), 'vEthernet (WSL)': a('172.20.0.1', 20) })
  assert.deepEqual(r.map((x) => [x.name, x.count, x.part]), [['172.16.4.0/22', 1022, false], ['10.20.30.0/24', 254, true]])
})
test('neighbours are read on macOS, Linux and Windows, without the ones that never answered', () => {
  assert.deepEqual(neighbours('? (172.16.4.1) at 2:0:5e:10:0:a1 on en1 ifscope [ethernet]\n? (172.16.4.9) at (incomplete) on en1 ifscope [ethernet]\n? (224.0.0.251) at 1:0:5e:0:0:fb on en1\n? (172.16.7.255) at ff:ff:ff:ff:ff:ff on en1'), ['172.16.4.1'])
  assert.deepEqual(neighbours('IP address       HW type     Flags       HW address            Mask     Device\n10.0.0.1         0x1         0x2         02:00:5e:10:00:a1     *        eth0\n10.0.0.9         0x1         0x0         00:00:00:00:00:00     *        eth0'), ['10.0.0.1'])
  assert.deepEqual(neighbours('Interface: 10.0.0.5 --- 0x4\n  Internet Address      Physical Address      Type\n  10.0.0.1              02-00-5e-10-00-a1     dynamic\n  10.0.0.255            ff-ff-ff-ff-ff-ff     static'), ['10.0.0.1'])
})
test('a Bonjour answer is read, and a bad one cannot hang or crash it', () => {
  const q = question(['_ssh._tcp.local']); assert.deepEqual(answers(q), []) // a question is no answer
  const head = Buffer.from(q); head.writeUInt16BE(0x8400, 2); head.writeUInt16BE(1, 6); head.writeUInt16BE(1, 10)
  const name = Buffer.from('Ann’s Mac'), rr = (type, body) => { const b = Buffer.alloc(10); b.writeUInt16BE(type, 0); b.writeUInt16BE(1, 2); b.writeUInt16BE(body.length, 8); return Buffer.concat([b, body]) }
  const full = Buffer.concat([head, Buffer.from([0xc0, 12]), rr(12, Buffer.concat([Buffer.from([name.length]), name, Buffer.from([0xc0, 12])])), Buffer.from([3]), Buffer.from('mac'), Buffer.from([0]), rr(1, Buffer.from([10, 0, 0, 7]))])
  assert.deepEqual(answers(full), [{ type: 'PTR', name: ['_ssh', '_tcp', 'local'], to: ['Ann’s Mac', '_ssh', '_tcp', 'local'] }, { type: 'A', name: ['mac'], to: '10.0.0.7' }])
  const loop = Buffer.from(full); loop.writeUInt16BE(0xc000 | q.length, q.length); assert.throws(() => answers(loop))
  for (let n = 0; n < full.length; n += 1) try { answers(full.subarray(0, n)) } catch { /* cut short: refused, not hung */ }
})
test('what is found about one address is one item, with the best name and kind', () => {
  const { items, note } = gather()
  note('10.0.0.7', { name: 'mac', rank: 2, from: 'Bonjour' }); note('10.0.0.7', { name: 'Ann\u001b’s Mac', rank: 3, service: 'Remote login (SSH)', host: 'mac.local', from: 'Bonjour' }); note('10.0.0.7', { name: 'ann', rank: 4, host: 'ann', from: 'SSH settings' })
  assert.deepEqual(items.get('10.0.0.7'), { id: '10.0.0.7', name: 'ann', address: '10.0.0.7', host: 'ann', services: ['Remote login (SSH)'], from: ['Bonjour', 'SSH settings'] })
  const k = (services, from = ['Scan']) => kind({ services, from })
  assert.deepEqual([k(['File sharing']), k(['Printing', 'File sharing']), k(['HomeKit', 'Remote login (SSH)']), k(['AirPlay', 'HomeKit']), k(['iPhone or iPad']), k([]), k([], ['SSH settings']), k(['Web page'], ['Router'])], ['Computer', 'Printer', 'Home device', 'TV or speaker', 'Phone or tablet', 'Unknown', 'Computer', 'Router'])
})
test('what was found is kept for the next start, and a damaged file is no trouble', async (t) => {
  const file = join(temp(t), 'network.json'), make = () => finder({ file, command: [process.execPath, '-e', 'console.log(JSON.stringify([{address:"10.0.0.7",name:"Mac",services:["Remote login (SSH)"],from:["Scan"]},{host:"-oProxyCommand=x"},null]))'], machines: () => [{ id: 'm', type: 'ssh', host: '10.0.0.8' }], changed() {} })
  const f = make(); assert.equal(f.looked(), false); await f.find('look')
  f.set('10.0.0.7', { problem: 'Permission denied', todo: 'Do this', run: 'ssh-copy-id 10.0.0.7', tried: 'me@10.0.0.7' })
  const g = make(); assert.equal(g.looked(), true); assert.deepEqual(g.view().items.map((i) => [i.name, i.problem, i.tried, i.machine]), [['Mac', 'Permission denied', 'me@10.0.0.7', null]])
  await g.find('scan'); assert.equal(g.item('10.0.0.7').todo, 'Do this') // still being set up
  if (process.platform !== 'win32') assert.equal(statSync(file).mode & 0o77, 0)
  writeFileSync(file, '{"items":5'); assert.equal(make().view().items.length, 0)
})
test('health is read here, passes the check, and says what is wrong', async () => {
  const d = await healthReader()(), m = checked({ type: 'data', source: 'health', data: { ...d, extra: 1 } }); assert.equal(m.error, undefined); assert.equal(m.data.extra, undefined)
  assert.ok(d.system && d.cores > 0 && d.memory.total > 0 && d.disk.free > 0 && d.cpu >= 0 && d.cpu <= 100)
  assert.match(checked({ type: 'data', source: 'health', data: { ...d, disk: { total: 'x' } } }).error, /expected form/)
  const GB = 2 ** 30, on = (more, reads = ['health']) => ({ id: 'a', name: 'A', type: 'local', online: true, reads, agents: [], sources: { health: { data: { system: 'S', hub: '1.0.0', node: '22', up: 1, cores: 8, cpu: 5, memory: { total: 8 * GB, used: 4 * GB }, disk: { total: 500 * GB, free: 200 * GB }, battery: null, ...more }, fresh: true, checked: 1 } } })
  assert.deepEqual(health(on({}), '1.0.0').wrong, []); assert.match(health(on({}), '2.0.0').wrong[0], /has Agent Hub 1.0.0, this hub is 2.0.0/)
  const full = on({ disk: { total: 500 * GB, free: 2 * GB } }); assert.match(health(full, '1.0.0').wrong[0], /nearly full: 2 GB free/); assert.ok(cards([full]).some((c) => c.state === 'disk full'))
  assert.match(health({ ...on({}, ['tasks']), sources: {} }).wrong[0], /older Agent Hub/)
})
test('each computer stands in one column', () => {
  const m = (id, more) => ({ id, name: id, type: 'ssh', online: false, off: false, error: null, sources: {}, ...more }), i = (id, more) => ({ id, host: id, address: id, name: '', kind: 'Computer', services: [], from: [], machine: null, ...more })
  const s = stations([m('a', { online: true }), m('b', { error: 'no answer' }), m('c', { off: true })], { host: 'here', items: [i('1'), i('2', { problem: 'x' }), i('3', { kind: 'Printer' }), i('4', { machine: 'a' }), i('5', { kind: 'Unknown', checking: true })] })
  assert.deepEqual(s.map((x) => [x.id, x.col, x.state]), [['this', 'found', 'this computer'], ['a', 'on', 'connected'], ['b', 'off', 'offline'], ['c', 'off', 'switched off here'], ['1', 'found', 'found'], ['2', 'setup', 'needs setup'], ['5', 'found', 'checking']])
  assert.equal(cards([m('c', { off: true })]).length, 0) // switched off by the person: nothing to look at
})
test('an answer that names nothing is passed over, and one asleep is found where it is', () => {
  const { items, note } = gather(), nets = ranges({ en0: [{ address: '10.0.0.5', cidr: '10.0.0.5/24' }] }), ssh = ['_ssh', '_tcp', 'local']
  heard([{ from: '10.0.0.9', records: [{ type: 'PTR', name: ssh, to: [] }, { type: 'PTR', name: [], to: [] }, { type: 'PTR', name: ['1', 'arpa'], to: [] }] }, { from: '10.0.0.8', records: [{ type: 'PTR', name: ssh, to: ['Mac', ...ssh] }, { type: 'SRV', name: ['Mac', ...ssh], to: ['mac', 'local'] }, { type: 'A', name: ['mac', 'local'], to: '10.0.0.7' }] }], note, nets)
  assert.deepEqual([...items.values()].map((i) => [i.id, i.host, i.name]), [['10.0.0.7', 'mac.local', 'Mac']])
})
test('SSH settings are read as text, and nothing in them is run', () => {
  const s = sshSettings('User all\nHost air "studio"  # mine\n  HostName 10.0.0.7\n  User ann\nHost *.lab !x.lab\n  HostName %h.example\nMatch exec "touch /tmp/no" host pc\n  HostName 1.2.3.4\nHost git\n  user=git\n')
  assert.deepEqual(s.names, ['air', 'studio', 'git']); assert.deepEqual(s.of('air'), { name: '10.0.0.7', user: 'all' }); assert.equal(s.of('bob@studio').user, 'bob'); assert.equal(s.of('a.lab').name, 'a.lab.example'); assert.equal(s.of('x.lab').name, 'x.lab'); assert.equal(s.of('pc').name, 'pc')
  assert.doesNotMatch(readFileSync(new URL('../hub/network.mjs', import.meta.url), 'utf8'), /run\('ssh'/)
})
test('a computer added by name and user is known as connected afterwards', async () => {
  const machines = [], f = finder({ file: null, command: [process.execPath, '-e', 'console.log("[]")'], machines: () => machines, changed() {} })
  f.set('box', {}); machines.push({ id: 'b', type: 'ssh', host: 'ann@box' }); f.set('box', { tried: 'ann@box' }); assert.equal(f.view().items[0].machine, 'b')
  f.set('box', { problem: 'x' }); assert.equal(f.item('box').tried, 'ann@box')
})
