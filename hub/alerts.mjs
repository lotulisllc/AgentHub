// Which cards are news, and telling the person about them outside the page.
import { run } from '../collector/util.mjs'
import { AGENTS, fresh } from './cards.mjs'

const AGAIN = 30 * 60000 // something gone for this long is news when it comes back
/**
 * Returns a function to call every few seconds with the cards and computers; it gives the cards to tell about.
 * Told once each, after two sightings in a row. What was already so when the hub first read a source is not news.
 * `of` gives a card's alert, or nothing when that card is no news. `open`: what stood open at the start is news too, but not what was done.
 * `say` decides about an alert: true tells it, false keeps it for later, null forgets it.
 */
export function newsWatcher(of = (c) => c.alert, open = false) {
  const known = new Map(), read = new Set()
  let pass = 0, last = 0, hold = 0
  return (list, all, now = Date.now(), say = () => true) => {
    if (last && now - last > 60000) hold = now + 60000 // this computer slept: agents need a moment to go on
    last = now; pass += 1
    const first = new Set()
    for (const m of all) for (const s of [...AGENTS, 'git', 'usage']) { const k = `${m.id}|${s}`; if (fresh(m, s) && !read.has(k)) { read.add(k); first.add(k) } }
    const news = []
    for (const c of list) {
      const alert = c.off ? null : of(c); if (!alert) continue
      const id = `${c.key}|${c.state}|${alert.id}`, old = known.get(id)
      const k = old ? { ...old, seen: old.pass === pass - 1 ? old.seen + 1 : 1, pass, at: now } : { seen: 1, pass, at: now, told: (!open || !!alert.done) && alert.from.some((f) => first.has(f)) }, tell = say(alert)
      if (tell === null) k.told = true
      if (!k.told && tell && k.seen >= 2 && now >= hold) { k.told = true; news.push(c) }
      known.set(id, k)
    }
    for (const [id, k] of known) if (now - k.at > AGAIN) known.delete(id)
    return news
  }
}
/** Title and text for some news. Only the title of the work and its state: what an agent said stays on the page. */
export function wording(news) {
  if (news.length > 3) return [['Agent Hub', `${news.length} agents need a look: ${news.slice(0, 3).map((c) => c.title).join(', ')} and more`]]
  return news.map((c) => [`Agent Hub: ${c.state}`, `${c.title}${c.machine ? ` on ${c.machine}` : ''}`])
}
const DESKTOP = {
  darwin: (title, text) => ['osascript', ['-e', 'on run a', '-e', 'display notification (item 2 of a) with title (item 1 of a)', '-e', 'end run', title, text]],
  linux: (title, text) => ['notify-send', ['--', title, text]],
}
export async function tell(news, { alerts = true, alertCommand = null } = {}) {
  for (const [title, text] of wording(news).map((w) => w.map((s) => s.replace(/[\u0000-\u001f\u007f-\u009f]+/g, ' ').slice(0, 300)))) { // a title can come from another computer
    const jobs = []
    if (alerts && DESKTOP[process.platform]) jobs.push(run(...DESKTOP[process.platform](title, text), { timeout: 10000 }))
    if (alertCommand) jobs.push(run(alertCommand[0], [...alertCommand.slice(1), title, text], { timeout: 20000 }).then((r) => { if (!r.ok) console.error(`alertCommand failed: ${r.err}`) }))
    await Promise.all(jobs)
  }
}
