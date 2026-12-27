// Alerts on the person's phone, through ntfy (ntfy.sh, a free app without an account, or a server of one's own).
// Off until it is turned on. A topic is a long random name: who knows it can read the alerts, so it is treated as a password.
import { randomInt } from 'node:crypto'
import { run } from '../collector/util.mjs'

const LETTERS = 'abcdefghjkmnpqrstuvwxyz23456789' // none that look alike: it is typed on a phone
export const newTopic = () => `hub-${Array.from({ length: 4 }, () => Array.from({ length: 4 }, () => LETTERS[randomInt(LETTERS.length)]).join('')).join('-')}`
const AWAY = 5 * 60 // seconds without a key or the mouse before the person counts as away
const MAX = 5 // alerts in one minute; more are told as one
/** The settings as they are used, or null when it is off or cannot be used. */
export function phoneSettings(p) {
  if (!p || typeof p !== 'object' || !/^[\w-]{16,64}$/.test(p.topic || '')) return null
  let server; try { server = new URL(p.server || 'https://ntfy.sh') } catch { return null }
  if (server.protocol !== 'https:' && !(server.protocol === 'http:' && p.server)) return null
  return { topic: p.topic, server: server.origin, titles: p.titles === true, done: p.done === true, always: p.always === true }
}
/** Seconds since anyone used this computer, null where that cannot be told, undefined when a Mac did not say. */
export async function idleSeconds() {
  if (process.platform !== 'darwin') return null
  const r = await run('ioreg', ['-n', 'IOHIDSystem', '-d', '4', '-r', '-k', 'HIDIdleTime'], { timeout: 5000 }), n = /"HIDIdleTime"\s*=\s*(\d+)/.exec(r.out)
  return n ? Number(n[1]) / 1e9 : undefined
}
/** What to do about an alert now (see newsWatcher). idle: as idleSeconds gives it. */
export const whenToTell = (p, idle, now = Date.now()) => (alert) => {
  if (alert.done && !p.done) return null
  if (p.always || idle === null) return true
  if (idle === undefined) return false // not known just now: it waits
  if (alert.done && alert.at < now - idle * 1000) return null // the person was here when it ended
  return idle >= AWAY
}
const plainText = (s, n) => String(s).replace(/[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g, ' ').trim().slice(0, n)
/** What the phone shows for a card: [title, text]. Names of work only when the person allowed that. */
export function phoneWords(c, titles) {
  const who = c.work?.agent || c.agent || '', where = c.machine ? ` on ${c.machine}` : ''
  return [plainText(`${who ? `${who}: ` : ''}${c.state}`, 100), plainText(titles ? `${c.title}${where}` : `Look at the board${where}`, 200)]
}
export async function send(p, [title, message]) {
  try {
    const r = await fetch(`${p.server}/`, { method: 'POST', redirect: 'error', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ topic: p.topic, title, message }), signal: AbortSignal.timeout(15000) })
    await r.body?.cancel(); return r.ok ? null : `The service answered ${r.status}`
  } catch (e) { return `It could not be reached: ${e.cause?.code || e.name}` }
}
/** Sends news, a few at most: the rest as one. `now` gives the settings, asked before each one: what was turned off meanwhile is not sent. `still`: whether a card stands as it did. */
export async function toPhone(now, news, still = () => true) {
  const topic = now()?.topic, few = news.length > MAX ? [null] : news; let error = null
  for (const c of few) {
    const p = now(); if (!p || p.topic !== topic) break
    if (c && ((c.away?.done && !p.done) || !still(c))) continue
    error = await send(p, c ? phoneWords(c, p.titles) : ['Agent Hub', `${news.length} things need a look on the board`]) || error
  }
  return error
}
