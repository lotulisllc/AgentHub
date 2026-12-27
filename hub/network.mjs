// What is on this computer's network. look() is quiet: it asks computers to announce themselves (Bonjour), and reads what this
// computer already knows: its SSH settings and its table of neighbours. scan() knocks on every address, and runs only when asked.
import { createSocket } from 'node:dgram'
import { promises as dns } from 'node:dns'
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { connect, isIPv4 } from 'node:net'
import { homedir, hostname, networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { run } from '../collector/util.mjs'
import { clean, isHost } from './computers.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms)), within = (p, ms, other = null) => Promise.race([Promise.resolve(p).catch(() => other), wait(ms).then(() => other)])
const num = (ip) => ip.split('.').reduce((n, b) => n * 256 + Number(b), 0), ip = (n) => [24, 16, 8, 0].map((b) => Math.floor(n / 2 ** b) % 256).join('.')
const isPrivate = (a) => /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a)
const LARGEST = 1024 // addresses scanned at most on one network; a larger one is scanned around this computer only
/** This computer's own private networks: [{ name, first, last, count, own, part }]. Virtual ones (containers, VPNs) are left out. */
export function ranges(all = networkInterfaces()) {
  const out = []
  for (const [name, list] of Object.entries(all)) for (const a of list || []) {
    if (a.internal || !isIPv4(a.address) || !isPrivate(a.address) || /^(docker|br-|veth|vmnet|vboxnet|vethernet|utun|tun|tap|bridge|virbr|zt|tailscale|wg)/i.test(name)) continue
    const bits = Number(a.cidr?.split('/')[1]); if (!(bits >= 8 && bits <= 30)) continue
    const part = 2 ** (32 - bits) > LARGEST, size = 2 ** (32 - (part ? 24 : bits)), net = Math.floor(num(a.address) / size) * size
    if (!out.some((r) => r.first === net + 1)) out.push({ name: `${ip(net)}/${part ? 24 : bits}`, first: net + 1, last: net + size - 2, count: size - 2, own: a.address, part })
  }
  return out
}
const inside = (list, a) => list.some((r) => num(a) >= r.first && num(a) <= r.last)

// Bonjour: a question to everyone on the network. From a port of our own, so each answers to us alone.
const label = (s) => { const b = Buffer.from(s).subarray(0, 63); return Buffer.concat([Buffer.from([b.length]), b]) }
export function question(names) {
  const head = Buffer.alloc(12); head.writeUInt16BE(names.length, 4)
  return Buffer.concat([head, ...names.flatMap((n) => [...n.split('.').map(label), Buffer.from([0, 0, 12, 0, 1])])])
}
/** The records of an answer: [{ type, name: [labels], to: [labels] | address }]. Throws on anything malformed. */
export function answers(b) {
  let at = 12; const out = []
  const name = (from) => { // names can point back into the message; `jumps` ends a loop of them
    const labels = []; let p = from, end = 0, jumps = 0
    for (;;) {
      const n = b.readUInt8(p)
      if (n >= 192) { if (jumps += 1, jumps > 20) throw new Error('loop'); end ||= p + 2; p = b.readUInt16BE(p) & 0x3fff; continue }
      if (!n) return [labels, end || p + 1]
      if (n > 63 || p + 1 + n > b.length || labels.length > 40) throw new Error('name'); labels.push(b.toString('utf8', p + 1, p + 1 + n)); p += 1 + n
    }
  }
  if (!(b.readUInt16BE(2) & 0x8000)) return out // a question
  for (let i = b.readUInt16BE(4); i > 0; i -= 1) at = name(at)[1] + 4
  for (let i = b.readUInt16BE(6) + b.readUInt16BE(8) + b.readUInt16BE(10); i > 0; i -= 1) {
    const [n, p] = name(at), type = b.readUInt16BE(p), size = b.readUInt16BE(p + 8), d = p + 10; at = d + size
    if (at > b.length) throw new Error('short')
    if (type === 12) out.push({ type: 'PTR', name: n, to: name(d)[0] }); else if (type === 33) out.push({ type: 'SRV', name: n, to: name(d + 6)[0] }); else if (type === 1 && size === 4) out.push({ type: 'A', name: n, to: [...b.subarray(d, at)].join('.') })
  }
  return out
}
/** Asks for these names on each network: [{ from: address, records }]. */
async function bonjour(names, ms) {
  const got = [], open = []
  for (const r of ranges()) {
    const s = createSocket({ type: 'udp4', reuseAddr: true }); open.push(s)
    s.on('error', () => {}).on('message', (m, a) => { if (got.length < 5000 && isPrivate(a.address)) try { got.push({ from: a.address, records: answers(m) }) } catch { /* not an answer */ } })
    s.bind(0, r.own, () => { try { s.setMulticastInterface(r.own); s.setMulticastTTL(1) } catch { return }
      const send = () => { for (let i = 0; i < names.length; i += 8) try { s.send(question(names.slice(i, i + 8)), 5353, '224.0.0.251', () => {}) } catch { /* closed */ } }
      send(); setTimeout(send, ms / 3).unref() })
  }
  if (open.length) await wait(ms)
  for (const s of open) try { s.close() } catch { /* never opened */ }
  return got
}
const SERVICES = { _ssh: 'Remote login (SSH)', '_sftp-ssh': 'Remote login (SSH)', _rfb: 'Screen sharing', _smb: 'File sharing', _afpovertcp: 'File sharing', _workstation: 'Workstation', _ipp: 'Printing', _ipps: 'Printing', _printer: 'Printing', '_pdl-datastream': 'Printing', _airplay: 'AirPlay', _raop: 'AirPlay', _googlecast: 'Google Cast', _sonos: 'Sonos', _hap: 'HomeKit' }
const PORTS = { 22: 'Remote login (SSH)', 445: 'File sharing', 548: 'File sharing', 3389: 'Remote Desktop', 5900: 'Screen sharing', 631: 'Printing', 9100: 'Printing', 8009: 'Google Cast', 80: 'Web page', 443: 'Web page', 62078: 'iPhone or iPad' }
const COMPUTER = ['Remote login (SSH)', 'File sharing', 'Remote Desktop', 'Screen sharing', 'Workstation']
/** What it looks like, from what it offers. */
export function kind(i) {
  const has = (...s) => s.some((x) => i.services.includes(x))
  if (i.from.includes('Router')) return 'Router'
  if (has('Printing')) return i.from.includes('SSH settings') || has('Remote login (SSH)') ? 'Computer' : 'Printer'
  if (has('HomeKit') && !has('File sharing', 'Screen sharing', 'AirPlay') && !i.from.includes('SSH settings')) return 'Home device'
  if (has(...COMPUTER) || i.from.includes('SSH settings')) return 'Computer'
  if (has('AirPlay', 'Google Cast', 'Sonos')) return 'TV or speaker'
  return has('iPhone or iPad') ? 'Phone or tablet' : 'Unknown'
}
/** Neighbours in the output of arp or /proc/net/arp: the addresses that have answered with a hardware address. */
export const neighbours = (text) => text.split('\n').flatMap((l) => {
  const a = /\b(\d{1,3}(?:\.\d{1,3}){3})\b/.exec(l)?.[1], mac = /\b([0-9a-f]{1,2}(?:[:-][0-9a-f]{1,2}){5})\b/i.exec(l)?.[1].toLowerCase()
  return a && isIPv4(a) && mac && !/^(00?[:-]){5}00?$|^ff[:-]|^0?1[:-]0?0[:-]5e/.test(mac) ? [a] : []
})
async function arp() {
  if (process.platform === 'linux') try { return neighbours(readFileSync('/proc/net/arp', 'utf8')) } catch { /* no table */ return [] }
  return neighbours((await run('arp', [process.platform === 'win32' ? '-a' : '-an'], { timeout: 10000 })).out)
}
async function router() {
  const [cmd, args] = { win32: ['route', ['print', '-4', '0.0.0.0']], linux: ['ip', ['route', 'show', 'default']] }[process.platform] || ['netstat', ['-rn', '-f', 'inet']]
  return /^\s*(?:default(?: via)?|0\.0\.0\.0\s+0\.0\.0\.0)\s+(\d+\.\d+\.\d+\.\d+)/m.exec((await run(cmd, args, { timeout: 10000 })).out)?.[1] || null
}
const sshFile = (f) => { try { return readFileSync(join(homedir(), '.ssh', f), 'utf8') } catch { return '' } }
/** What an SSH settings file says in plain words: { names, of(host) }. It is only read: asking ssh itself could run commands named in it. */
export function sshSettings(text) {
  const blocks = [{ hosts: ['*'] }], fits = (host, p) => new RegExp(`^${p.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.')}$`, 'i').test(host)
  for (const l of text.split(/\r?\n/)) {
    const m = /^\s*([a-z]+)(?:\s*=\s*|\s+)(.+?)\s*$/i.exec(l); if (!m) continue
    const key = m[1].toLowerCase(), value = m[2].replace(/\s+#.*$/, '').replace(/^"(.*)"$/, '$1')
    if (key === 'host') blocks.push({ hosts: value.split(/\s+/).map((h) => h.replace(/^"|"$/g, '')) }); else if (key === 'match') blocks.push({ hosts: [] })
    else if (key === 'hostname' || key === 'user') blocks.at(-1)[key] ??= value
  }
  const names = [...new Set(blocks.flatMap((b) => b.hosts))].filter((h) => isHost(h) && !/[*?!]/.test(h))
  const get = (host, key) => blocks.find((b) => b[key] && b.hosts.some((p) => !p.startsWith('!') && fits(host, p)) && !b.hosts.some((p) => p.startsWith('!') && fits(host, p.slice(1))))?.[key]
  return { names, of: (host) => { const at = host.replace(/^.*@/, ''); return { name: (get(at, 'hostname') || at).replace(/%h/g, at), user: host.includes('@') ? host.replace(/@[^@]*$/, '') : get(at, 'user') } } }
}
/** Where an SSH name leads: { address, name, user }. */
export async function whereIs(host, known = sshSettings(sshFile('config'))) {
  const { name, user } = known.of(host), found = isIPv4(name) ? name : isHost(name) ? (await within(dns.lookup(name, { family: 4 }), 4000))?.address : null
  return { address: found || null, name, user }
}
async function sshNames() {
  const config = sshSettings(sshFile('config')), hosts = config.names
  const known = sshFile('known_hosts').split('\n').flatMap((l) => /^[#|@]/.test(l) ? [] : l.split(' ')[0].split(',')).filter((h) => isHost(h) && (isPrivate(h) || /\.(local|lan|home)$/i.test(h)))
  return (await Promise.all([...new Set([...hosts, ...known])].slice(0, 60).map(async (host) => ({ host, ...await whereIs(host, config) })))).filter((x) => x.user !== 'git' && !/(^|\.)(github\.com|gitlab\.com|bitbucket\.org|codeberg\.org|azure\.com)$/i.test(x.name))
}
/** Several things found about one address become one item. */
export function gather() {
  const items = new Map(), best = new Map() // the best name so far: `rank` says how good one is
  const note = (address, { name, rank = 1, host, service, from }) => {
    const id = address || host; if (!id) return
    const i = items.get(id) || { id, name: '', address: address || null, host: address || host, services: [], from: [] }
    if (from && !i.from.includes(from)) i.from.push(from)
    if (service && !i.services.includes(service)) i.services.push(service)
    if (host && (i.host === i.address || from === 'SSH settings')) i.host = host
    const n = clean(name).slice(0, 80); if (n && rank > (best.get(id) || 0)) { i.name = n; best.set(id, rank) }
    items.set(id, i)
  }
  return { items, note }
}
export function heard(got, note, nets) {
  for (const { from, records } of got) for (const r of records) if (r.type === 'PTR') {
    if (r.name.at(-1) === 'arpa') { const a = r.name.slice(0, 4).reverse().join('.'); if (isIPv4(a) && inside(nets, a)) note(a, { name: r.to[0], rank: 2, from: 'Bonjour' }); continue }
    const service = SERVICES[r.name[0]]; if (!service || !r.to[0]) continue
    const target = records.find((x) => x.type === 'SRV' && x.name.join('.') === r.to.join('.'))?.to.join('.'), a = records.find((x) => x.type === 'A' && x.name.join('.') === target && inside(nets, x.to))?.to || from // another may answer for one asleep
    note(a, { name: r.name[0] === '_raop' ? '' : r.to[0].replace(/ \[[0-9a-f:]+\]$/i, ''), rank: 3, service, host: target && isHost(target) ? target : null, from: 'Bonjour' })
  }
}
/** The quiet look. */
export async function look() {
  const nets = ranges(), { items, note } = gather()
  const [got, near, names, gate] = await Promise.all([bonjour(Object.keys(SERVICES).map((s) => `${s}._tcp.local`), 3000), arp(), sshNames(), router()])
  for (const n of names) note(n.address, { name: isIPv4(n.host) ? '' : n.host, rank: 4, host: n.host, from: 'SSH settings' })
  for (const a of near) if (inside(nets, a)) note(a, { from: 'Seen by this computer' })
  heard(got, note, nets)
  if (gate && items.has(gate)) note(gate, { from: 'Router' })
  return finish(items)
}
const finish = (items) => { const own = new Set(Object.values(networkInterfaces()).flat().map((a) => a.address)); return [...items.values()].filter((i) => !own.has(i.address) && !/^127\./.test(i.address || '')).map((i) => ({ ...i, kind: kind(i) })) }
const knock = (host, port, ms) => new Promise((r) => {
  const done = (v) => { clearTimeout(timer); s.destroy(); r(v) }, s = connect({ host, port }), timer = setTimeout(() => done(null), ms)
  s.on('connect', () => done('open')).on('error', (e) => done(/REFUSED|RESET/.test(e.code) ? 'closed' : null))
})
async function each(list, n, f) { const left = [...list]; await Promise.all(Array.from({ length: Math.min(n, left.length) }, async () => { while (left.length) await f(left.shift()) })) }
/** The full scan: every address of this computer's own networks, then what each one that is there offers. */
export async function scan(progress = () => {}, nets = ranges()) {
  const quiet = look().catch(() => []), { items, note } = gather(), all = nets.flatMap((r) => Array.from({ length: r.count }, (_, k) => ip(r.first + k))).filter((a) => !nets.some((r) => r.own === a)), there = new Set()
  let done = 0
  await each(all, 100, async (a) => { const k = await knock(a, 22, 600); if (k) { there.add(a); note(a, { from: 'Scan', service: k === 'open' ? PORTS[22] : null }) } done += 1; progress(done, all.length) })
  for (const a of await arp()) if (inside(nets, a)) there.add(a) // it did not answer the knock, but the network knows it
  const more = Object.keys(PORTS).filter((p) => p !== '22')
  await each([...there].flatMap((a) => more.map((p) => [a, p])), 100, async ([a, p]) => { note(a, { from: 'Scan', service: await knock(a, Number(p), 700) === 'open' ? PORTS[p] : null }) })
  const [names] = await Promise.all([Promise.all([...there].slice(0, 300).map(async (a) => [a, (await within(dns.reverse(a), 3000))?.[0]?.split('.')[0]])), bonjour([...there].slice(0, 300).map((a) => `${a.split('.').reverse().join('.')}.in-addr.arpa`), 2000).then((g) => heard(g, note, nets))])
  for (const i of await quiet) { for (const s of i.services.length ? i.services : [null]) note(i.address, { name: i.name, rank: 5, host: i.host, service: s, from: i.from[0] }); for (const f of i.from) note(i.address, { host: i.address ? null : i.host, from: f }) }
  for (const [a, n] of names) if (n && !/^\d+$|\d+-\d+-\d+/.test(n)) note(a, { name: n })
  return finish(items)
}

const text = (v, n = 300) => typeof v === 'string' ? clean(v).slice(0, n) : '', texts = (v) => Array.isArray(v) ? v.filter((x) => typeof x === 'string').map((x) => text(x, 60)).slice(0, 20) : []
/** An item from a file or a command of the person's own, with only what is known. Null when it is none. */
function item(v) {
  const host = text(v?.host) || text(v?.address); if (!isHost(host)) return null
  const i = { id: text(v.address) || host, name: text(v.name, 80), address: isIPv4(v.address || '') ? v.address : null, host, services: texts(v.services), from: texts(v.from), at: Number(v.at) || Date.now() }
  return { ...i, kind: text(v.kind, 40) || kind(i), ...(isHost(v.tried) ? { tried: v.tried } : {}), ...(v.problem ? { problem: text(v.problem), todo: text(v.todo, 500), run: text(v.run, 1000) || null } : {}) }
}
/** Keeps what was found, in `file` if there is one, and tells `changed` when it changes. `machines` gives the hub's computers. */
export function finder({ file, command, machines, changed }) {
  let state = { looked: null, scanned: null, items: [] }, busy = null, done = 0, total = 0, problem = null, told = 0
  if (file) try { const s = JSON.parse(readFileSync(file, 'utf8')); state = { looked: Number(s.looked) || null, scanned: Number(s.scanned) || null, items: s.items.map(item).filter(Boolean) } } catch { /* the first time */ }
  const checking = new Set(), mine = new Map() // an SSH host of the hub -> its address
  const save = () => { if (file) try { mkdirSync(dirname(file), { recursive: true, mode: 0o700 }); writeFileSync(`${file}.new`, JSON.stringify(state), { mode: 0o600 }); renameSync(`${file}.new`, file) } catch (e) { problem = `What was found could not be kept: ${e.message}` } }
  const machineOf = (i) => machines().find((m) => m.host && (m.host === i.host || m.host === i.tried || (i.address && mine.get(m.host) === i.address)))?.id || null
  const locate = () => Promise.all(machines().filter((m) => m.type === 'ssh' && !mine.has(m.host)).map(async (m) => { const a = (await whereIs(m.host)).address; if (a) mine.set(m.host, a) }))
  async function find(how) {
    if (busy) throw new Error(busy === 'scan' ? 'A scan is already running' : 'Already looking')
    busy = how; done = total = 0; problem = null; changed()
    try {
      let got
      if (command) { const r = await run(command[0], [...command.slice(1), how], { timeout: 60000 }); if (!r.ok) throw new Error(`networkCommand failed: ${r.err}`); got = JSON.parse(r.out).map(item).filter(Boolean) }
      else got = how === 'scan' ? await scan((d, t) => { done = d; total = t; if (Date.now() - told > 400) { told = Date.now(); changed() } }) : await look()
      await locate()
      const now = Date.now(), was = new Map(state.items.map((i) => [i.id, i])), nets = ranges(), out = got.map((i) => {
        const o = was.get(i.id); was.delete(i.id)
        const m = { at: now, ...(o?.tried ? { tried: o.tried } : {}), ...(o?.problem ? { problem: o.problem, todo: o.todo, run: o.run } : {}), ...i }
        if (o && how === 'look') { m.services = [...new Set([...i.services, ...o.services])]; m.from = [...new Set([...i.from, ...o.from])]; m.name = i.name || o.name; if (!command) m.kind = kind(m) }
        return m
      })
      // A scan says who is there now. What it did not find goes, unless the person was setting it up or it is elsewhere and recent.
      for (const o of was.values()) if (o.problem || (now - o.at < 7 * 86400000 && !(how === 'scan' && o.address && inside(nets, o.address)))) out.push(o)
      state = { looked: now, scanned: how === 'scan' ? now : state.scanned, items: out.slice(0, 2000) }; save()
    } catch (e) { problem = String(e.message || e).slice(0, 240) } finally { busy = null; changed() }
  }
  return {
    find, locate: () => locate().then(changed, () => {}), looked: () => !!state.looked,
    item: (id) => state.items.find((i) => i.id === id) || null,
    /** Changes what is known of one item, or adds it. */
    set(id, more) { const i = state.items.find((x) => x.id === id), next = item({ ...(i || { id, host: id, address: isIPv4(id) ? id : null, name: id, from: ['Added by you'], kind: 'Computer' }), problem: null, ...more }); if (next) state.items = [...state.items.filter((x) => x !== i), next]; save(); changed() },
    checking(id, on) { if (on) checking.add(id); else checking.delete(id); changed() }, isChecking: (id) => checking.has(id),
    met: (host, address) => { if (address) mine.set(host, address) },
    view: () => ({ network: true, busy, done, total, problem, looked: state.looked, scanned: state.scanned, ranges: command ? [] : ranges().map(({ name, count, part }) => ({ name, count, part })), host: hostname(),
      items: state.items.map((i) => ({ ...i, machine: machineOf(i), checking: checking.has(i.id) })) }),
  }
}
