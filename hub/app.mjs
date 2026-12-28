import { AGENTS, STATIONS, ago, awaited, cards, count, data, folder, fresh, health, limits, places, reading, same, sessions, stations, suggested, tightest, toReview, workers, until, writersIn, NAMES } from './cards.mjs'

// How this page reaches the hub: by itself in a browser or a window of its own, through the extension in VS Code and Cursor.
const editor = globalThis.swarmEditor, waiting = new Map()
let here = editor?.getState()?.view || '', asked = 0
const viaEditor = (type, body) => new Promise((resolve, reject) => {
  const id = asked += 1, done = (f, v) => { clearTimeout(timer); waiting.delete(id); f(v) }, timer = setTimeout(() => done(reject, new Error('no answer')), 70000)
  waiting.set(id, (v) => v ? done(resolve, v) : done(reject, new Error('no answer'))); editor.postMessage({ type, id, body })
})
const tellHub = async (body) => editor ? viaEditor('do', body) : (await fetch('/api/do', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
const hubConfig = async () => editor ? viaEditor('config') : (await fetch('/config')).json()
const section = () => editor ? here : location.hash.slice(1)
function goTo(view) { teamSaid = null; talkSaid = null; unsaySure = 0; stopSure = 0; if (editor) { here = view; editor.setState({ ...editor.getState(), view }); draw() } else location.hash = view }
const newId = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint8Array(16))].map((b, i) => (i === 6 ? b & 15 | 64 : i === 8 ? b & 63 | 128 : b).toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')

let net = null // what is on the network, and which hub this is
const M = new Map(), $ = (id) => document.getElementById(id)
const COLS = [['needs', 'Needs you'], ['queue', 'Queued'], ['work', 'Working'], ['idle', 'Idle sessions'], ['git', 'To commit or merge', 'Compared with the last fetch on that computer'], ['done', 'Done, last day']]
const TYPES = { session: 'Sessions', order: 'Orders', git: 'Branches' }, VIEWS = ['Tasks', 'Message Board', 'Agents', 'Usage', 'Computers', 'Network', 'Insights', 'Code base', 'Apps', 'Notes', 'Teamwork', 'Docs', 'Settings']
const TONE = { 'needs you': 'ask', 'no answer': 'ask', incomplete: 'ask', working: 'go', building: 'go', blocked: 'bad', stalled: 'bad', failed: 'bad', offline: 'bad', error: 'bad', quiet: 'ask', held: 'ask', compacted: 'ask', 'no progress': 'bad', 'same folder': 'ask', looping: 'bad', 'out of usage': 'bad', 'disk full': 'bad', connected: 'go', 'remote login is on': 'go', 'needs setup': 'ask', ready: 'go', 'changes needed': 'ask', 'nearly used up': 'ask', 'used up': 'bad' }
const pick = { machine: null, type: null }
const slug = (v) => v.toLowerCase().replace(/ /g, '-'), viewNow = () => VIEWS.find((v) => slug(v) === section()) || (net && !M.size ? 'Computers' : 'Tasks')
const el = (t, c, ...k) => { const e = document.createElement(t); if (c) e.className = c; e.append(...k.filter((x) => x != null && x !== '')); return e }
const button = (label, f, c) => { const b = el('button', c, label); b.type = 'button'; b.onclick = f; return b }

/** Makes `box` hold `items` in order, keeping each element that is already there: the reader's focus and place stay. */
function sync(box, items) {
  const had = new Map([...box.children].map((e) => [e.dataset.key, e])), focus = box.contains(document.activeElement) ? document.activeElement : null
  const at = focus ? [...box.children].findIndex((e) => e.contains(focus)) : -1
  const want = items.map(({ key, make, fill }) => { const e = had.get(key) || make(); e.dataset.key = key; had.delete(key); fill(e); return e })
  for (const e of had.values()) e.remove()
  want.forEach((e, i) => { if (box.children[i] !== e) box.insertBefore(e, box.children[i] || null) })
  if (focus && document.activeElement !== focus) { if (focus.isConnected) focus.focus(); else (want[Math.min(at, want.length - 1)]?.closest('[tabindex],button') || box.closest('section')?.querySelector('h2'))?.focus() }
}
/** Fills `e` again only when what it says has changed. */
function refill(e, sig, make) { const s = JSON.stringify(sig); if (e.dataset.sig === s) return; e.dataset.sig = s; e.replaceChildren(...make().filter((x) => x != null && x !== '')) }

function fillCard(e, c) {
  e.card = c; e.className = `card${c.off ? ' off' : ''}`
  const state = c.state + (M.size > 1 && c.machine ? ` · ${c.machine}` : '') + (c.off ? ' · last known, not live' : ''), when = ago(c.at)
  refill(e, [state, when, c.title, c.subs], () => [el('div', 'top', el('span', TONE[c.state] || '', state), el('span', '', when)), el('b', '', c.title), ...c.subs.map((x) => el('div', 'sub', x))])
}
const cardItem = (c) => ({ key: c.key, fill: (e) => fillCard(e, c), make: () => {
  const e = el('article'); e.tabIndex = 0; e.setAttribute('role', 'button')
  e.onclick = () => openCard(e.card); e.onkeydown = (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); openCard(e.card) } }
  return e
} })
const foldItem = (key, label, list) => ({ key, make: () => el('details', '', el('summary'), el('div')), fill: (e) => { e.firstChild.textContent = label; sync(e.lastChild, list.map(cardItem)) } })
const noteItem = (t) => ({ key: 'note', make: () => el('div', 'none'), fill: (e) => { e.textContent = t } })
const columns = (at, cols) => new Map(cols.map(([id, name, hint]) => {
  const n = el('span'), box = el('div', 'cards'), h = el('h2', '', name, n); h.tabIndex = -1
  const col = el('section', 'col', h, hint ? el('div', 'hint', hint) : null, box); col.setAttribute('aria-label', name); at.append(col)
  return [id, { n, box }]
}))
const boxes = columns($('board'), COLS), bays = columns($('stations'), STATIONS)
function filters(all) {
  const b = (key, label, on, f) => ({ key, make: () => el('button'), fill: (e) => { e.textContent = label; e.setAttribute('aria-pressed', on); e.onclick = () => { f(); draw() } } })
  sync($('filters'), [b('all', 'All', !pick.type && !pick.machine, () => { pick.type = pick.machine = null }), ...Object.entries(TYPES).map(([k, n]) => b(k, n, pick.type === k, () => { pick.type = pick.type === k ? null : k })),
    ...(all.length > 1 ? all.map((m) => b(`m${m.id}`, m.name, pick.machine === m.name, () => { pick.machine = pick.machine === m.name ? null : m.name })) : [])])
}

let heard = Date.now()
const hubUp = () => Date.now() - heard < 15000
/** The computers as they stand now: with no word from the hub, none of them is live. */
const machines = () => hubUp() ? [...M.values()] : [...M.values()].map((m) => ({ ...m, online: false, error: 'The hub is not answering' }))

const boardNow = () => cards(machines(), Date.now(), net?.queue, net?.compactions)

// The panel: a card's details, or a new task.
let shown = null // the open card's key
async function act(body, say, busy, got) {
  busy.disabled = true; say.className = 'msg dim'; say.textContent = 'Sending'
  let r
  try { r = await tellHub(body) } catch { r = { error: 'The hub is not answering. Look whether it happened before you try again' } }
  busy.disabled = false; say.className = `msg ${r.error ? 'bad' : 'go'}`; say.textContent = r.error || ''; if (!r.error) got?.(r)
  return !r.error
}
let panels = 0 // which panel is open: an answer that comes late must not touch the next one
function panel(title, ...k) {
  panels += 1; shown = null; $('panel').className = ''
  const h = el('h2', '', title); h.id = 'panel-title'
  $('panel').replaceChildren(button('Close', () => $('panel').close()), h, ...k.filter(Boolean)); if (!$('panel').open) $('panel').showModal()
}
$('panel').addEventListener('close', () => { if ($('panel').open) return; shown = null; // open again: this news is about the card before
  if (document.activeElement === document.body) (viewNow() === 'Tasks' ? $('board').querySelector('h2') : viewNow() === 'Computers' ? $('stations').querySelector('h2') : $('nav').querySelector('[aria-current]'))?.focus() })
const field = (label, input) => { input.id = `f-${label.replace(/\W/g, '')}`; const l = el('label', '', label); l.htmlFor = input.id; return [l, input] }
function openCard(c) {
  const detail = el('div'), acts = el('div'), say = el('div', 'msg'); say.setAttribute('role', 'status')
  if (c.task) {
    const t = el('textarea'); t.rows = 4; t.maxLength = 50000
    let sure
    const send = button('Send', async () => { const ok = await act({ do: 'reply', machine: c.task.machine, id: c.task.id, prompt: t.value, anyway: sure }, say, send); sure = !ok && /changing files in that folder/.test(say.textContent) ? 'yes' : undefined; send.textContent = sure ? 'Send anyway' : 'Send'; if (ok) t.value = '' }, 'go-btn')
    const stop = button('Stop', async () => { if (await act({ do: 'stop', machine: c.task.machine, id: c.task.id }, say, stop)) say.textContent = 'Stopping' })
    acts.append(el('div', 'when-idle', ...field('Reply', t), el('div', 'acts', send)), el('div', 'acts when-working', stop), say)
  }
  if (c.wait) {
    const id = c.wait.id, ask = (body, b) => act({ id, ...body }, say, b); let sure
    const now = button('Start now', async () => { const ok = await ask({ do: 'queuenow', anyway: sure }, now); sure = !ok && /changing files in that folder/.test(say.textContent) ? 'yes' : undefined; now.textContent = sure ? 'Start anyway' : 'Start now'; if (ok) $('panel').close() }, 'go-btn')
    const onward = button(`Let ${c.wait.agent} go on`, () => ask({ do: 'queuego', machine: shown?.card.wait?.broke || '', agent: c.wait.agent }, onward)); onward.className = 'onward'
    const first = button('Move to the front', async () => { if (await ask({ do: 'queuefirst' }, first)) say.textContent = 'It is the first now' }), out = button('Take out', async () => { if (await ask({ do: 'queuedrop' }, out)) $('panel').close() })
    acts.append(el('div', 'acts', onward, now, first, out), el('div', 'dim', 'Start now does not wait for a pause, an earlier failure or the task it comes after.'), say)
  }
  const w = c.work, next = w ? el('div', 'acts') : null, look = w && button('Review', () => openReview(w)), hand = w && button(w.review ? 'Have it fixed' : 'Hand over', () => openStart(w))
  if (w) next.append(look, hand)
  // A session that was compacted: a new one can go on with its work, or it may go on itself.
  const old = w && w.source !== 'git' ? el('div') : null, said = el('div', 'msg'); said.setAttribute('role', 'status')
  if (old) {
    const about = () => { const { id, source } = shown.card.worn; return { id, source, machine: w.machine } }, made = el('div')
    const anew = button('Continue in a fresh session', async () => { old.dataset.busy = 'yes'; await act({ do: 'fresh', ...about() }, said, anew, (r) => made.replaceChildren(
      el('p', 'go', r.opened ? 'A new Claude chat is open in VS Code, with its first words filled in. Read them, then send them. VS Code may ask first whether Claude may open the link.' : `Open a new chat in ${r.cwd}, with any agent, and send it this:`),
      ...(r.opened ? [el('p', 'dim', 'If you do not see it, open a new chat in that folder yourself and send it this:')] : []), command(r.prompt),
      el('p', 'dim', 'It reads what was asked, summed up and answered so far, and how the project stands. Then it tells you what it would do next, and waits. It may ask whether it may read that file.'),
      el('p', 'ask', 'Go on in the new chat only. Two at once can undo each other\'s work.'))); delete old.dataset.busy }, 'go-btn anew')
    const stay = button('Let this one go on', async () => { if (await act({ do: 'goon', ...about() }, said, stay)) said.textContent = 'You are told again when it reaches your limit once more' }, 'stay')
    old.append(el('div', 'acts', anew, stay), said, made)
  }
  panel(c.title, detail, old, next, acts); shown = { key: c.key, detail, acts, look, hand, old, card: c }; fillPanel(boardNow())
}
const HELP = { clash: 'Let one finish or stop it first, or give one of them its own copy of the project (git worktree).', git: 'To commit or push this, open that folder in VS Code, or start a task there.', order: 'Orders are changed in the studio, not here.', session: 'Answer this session in the window it runs in.' }
const helps = (m) => !!(m?.online && m.canStart?.length && m.reads.includes('usage')) // an older Swarm there cannot review or hand over
/** The other reviews of the very same changes. */
const siblings = (t) => t?.from?.kind === 'review' && t.from.group ? sessions(M.get(t.machine) || { sources: {} }, 'tasks').filter((x) => x.id !== t.id && x.from?.group === t.from.group) : []
function fillPanel(list) {
  if (!shown) return
  if (shown.live) { shown.live(); return }
  const now = list.find((x) => x.key === shown.key), c = now || shown.card, t = c.task
  if (now) shown.card = now
  if (c.work) {
    const w = c.work, m = machines().find((x) => x.id === w.machine), busy = t ? t.state === 'working' : c.state === 'working'
    shown.look.hidden = !helps(m) || busy || w.review || !now || !toReview(m, w.cwd); shown.hand.hidden = !helps(m) || busy || w.source === 'git' || w.source === 'others' || !now
  }
  if (shown.old) { shown.old.hidden = !c.worn; shown.old.querySelector('.anew').disabled = !now || !!c.off || !!shown.old.dataset.busy; shown.old.querySelector('.stay').hidden = !now || !c.worn?.over }
  if (c.wait) shown.acts.querySelector('.onward').hidden = !c.wait.broke || !now
  const also = siblings(t)
  refill(shown.detail, [c.state, c.off, c.machine, c.subs, c.worn?.line, t, c.wait, !now, also.map((x) => [x.agent, x.state, x.verdict])], () => [
    el('div', TONE[c.state] || 'dim', c.state + (c.machine ? ` on ${c.machine}` : '') + (c.off ? ', last known, not live' : '')), now ? null : el('p', 'ask', c.wait ? 'It has left the queue. When it was started, it is on the board as a task.' : 'This is no longer on the board.'),
    ...(t ? [el('p', '', `${t.agent} in ${t.cwd}`), el('p', 'dim', t.mode === 'edit' ? 'May change files in that folder' : 'May only read'), t.notes ? el('p', 'dim', 'It was given the project\'s notes') : null, t.from?.kind === 'asked' ? el('p', 'dim', `${t.from.agent} handed this out from a chat. The answer goes back to that chat.`) : null, c.worn ? el('p', c.worn.over ? 'ask' : 'dim', c.worn.line) : null, t.error ? el('p', 'bad', t.error) : null, t.refused.length ? el('p', 'ask', `Was not allowed to use: ${t.refused.join(', ')}`) : null,
      ...t.turns.flatMap((x, i) => [el('div', 'turn', el('div', 'who', 'You'), el('pre', '', x.prompt)), x.answer || i === t.turns.length - 1 ? el('div', 'turn', el('div', 'who', t.agent), el('pre', '', x.answer || (t.state === 'working' ? 'Working' : 'No answer'))) : null]), t.now ? el('p', 'go', `Now: ${t.now}`) : null,
      ...(also.length ? [el('h3', '', 'Other reviews of the same changes'), ...also.map((x) => { const b = button(`${x.agent}: ${x.verdict || x.state}`, () => { const o = boardNow().find((k) => k.task?.id === x.id); if (o) openCard(o) }); return el('p', '', b) })] : [])]
      : c.wait ? [el('p', '', c.wait.why), el('p', '', `${c.wait.agent} in ${c.wait.cwd || `${c.wait.project}, on whichever computer has room first`}`), el('p', 'dim', c.wait.mode === 'edit' ? 'May change files in that folder' : 'May only read'), el('div', 'turn', el('div', 'who', 'You'), el('pre', '', c.wait.prompt))]
      : [...c.subs.map((x) => el('p', '', x)), el('p', 'dim', c.state === 'same folder' ? HELP.clash : HELP[c.type] || '')])])
  if (t) { const w = t.state === 'working'; shown.acts.querySelector('.when-idle').hidden = w; shown.acts.querySelector('.when-working').hidden = !w && t.state !== 'stalled' }
}
const aiOf = (m, name) => m && data(m, 'ai')?.items.find((a) => a.name === name)
/** An agent's name in a list, with how much of its plan is used when that is known. */
const agentOption = (m, a) => { const l = m && tightest(m, a), o = el('option', '', l ? `${a} (${l.used}% of its ${l.name} used)` : a); o.value = a; return o }
$('new').onclick = () => openStart()
$('pause').onclick = () => act({ do: 'queuepause', options: net?.queue?.paused ? 'off' : 'on' }, $('said'), $('pause'))
/** The form that starts a task. `from`: the work that another agent goes on with, or a review whose findings it puts right. */
function openStart(from) {
  const able = machines().filter((m) => m.online && m.canStart?.length)
  if (!able.length) {
    panel('New task', el('p', '', 'No connected computer lets the hub start tasks yet.'), el('p', '', 'On each computer where it may, set "allowStart": true in collector.json in the Swarm folder, then restart the hub.')); return
  }
  const what = el('textarea'); what.rows = 6; what.maxLength = 50000
  if (from) what.value = from.review ? 'Put right what this review found. If a finding is wrong, leave it and say why.' : 'Go on with this work from where it stopped, and finish it.'
  const where = el('select', '', el('option', '', 'Choose a folder')); where.options[0].value = ''
  for (const m of able) for (const g of places(m)) {
    const group = el('optgroup'); group.label = able.length > 1 ? `${g.name} on ${m.name}` : g.name
    for (const p of g.folders) { const o = el('option', '', p.label); o.value = JSON.stringify([m.id, p.path]); group.append(o) }
    where.append(group)
  }
  // A project that several computers have can go to whichever has room.
  const both = new Map(); for (const m of able) for (const r of data(m, 'git')?.items || []) if (r.same && r.trees.some((t) => !t.error)) both.set(r.same, { name: r.name, on: new Set([...(both.get(r.same)?.on || []), m.name]) })
  const any = [...both].filter(([, x]) => x.on.size > 1); if (any.length) { const group = el('optgroup'); group.label = 'Whichever computer has room first'; for (const [k, x] of any) { const o = el('option', '', `${x.name} · ${[...x.on].join(' or ')}`); o.value = JSON.stringify(['', k]); group.append(o) } where.append(group) }
  const when = el('select'), turn = el('p', 'dim'), option = (v, label) => { const o = el('option', '', label); o.value = v; return o }
  when.append(option('now', 'Now'), option('queue', 'When there is room (put it in the queue)')); const ahead = boardNow().filter((c) => c.wait || (c.task && ['working', 'needs you'].includes(c.task.state)))
  if (ahead.length) { const group = el('optgroup'); group.label = 'After this one is done'; group.append(...ahead.map((c) => option(c.wait?.id || c.task.id, `${c.title}${c.wait ? ' (in the queue)' : ''}`))); when.append(group) }
  const who = el('select'), note = el('p', 'dim'), warn = el('p', 'ask'), say = el('div', 'msg'); say.setAttribute('role', 'status')
  const target = () => { if (from) return { m: M.get(from.machine), cwd: from.cwd }; const [id, cwd] = where.value ? JSON.parse(where.value) : []; return id === '' ? { any: cwd } : { m: M.get(id), cwd } }
  const waits = () => !from && when.value !== 'now'
  /** Whether an AI can do what is asked: one that was added may be only for reading, or not hold to it. */
  const fits = (a) => { const it = aiOf(target().m || able.find((m) => m.canStart.includes(a)), a); return !it || (mode() === 'read' ? it.reads : it.writes) !== false }
  const agentsFor = () => { const list = (target().m?.canStart || [...new Set(able.flatMap((m) => m.canStart))]).filter(fits), old = who.value; who.replaceChildren(...list.map((a) => agentOption(target().m, a))); if (list.includes(old)) who.value = old; start.disabled = !list.length }
  const radio = (v, label, on) => { const r = el('input'); r.type = 'radio'; r.name = 'mode'; r.value = v; r.checked = on; return el('label', '', r, ` ${label}`) }
  const modes = el('fieldset', '', el('legend', '', 'What it may do'), radio('read', 'Only read', !from || (from.mode === 'read' && !from.review)), radio('edit', 'Change files in that folder', !!from && (from.mode !== 'read' || from.review)))
  const mode = () => modes.querySelector('input:checked').value
  warn.setAttribute('role', 'status')
  /** Who else works in the chosen folder, when this task would change files too. */
  const others = () => { const { m, cwd } = target(); return m && mode() === 'edit' ? writersIn(m, cwd) : [] }
  let seen = '' // the others the person has been told about
  function clash() {
    const list = others(), text = list.length ? `${list.map((s) => `${s.agent} (${s.title})`).join(' and ')} ${list.length === 1 ? 'is' : 'are'} already working in this project copy and may change files there. Two at once can undo each other's work.` : ''
    if (waits()) { warn.textContent = ''; start.textContent = 'Put in the queue'; return '' }
    if (warn.textContent !== text) warn.textContent = text
    start.textContent = text ? 'Start anyway' : 'Start'
    return list.map((s) => s.id).join()
  }
  function explain() {
    note.textContent = mode() === 'read' ? 'It can look at files and answer. It cannot change any.'
      : aiOf(target().m || able.find((m) => m.canStart.includes(who.value)), who.value)?.edits || 'It can change files in that folder.'
    turn.textContent = !waits() ? '' : target().any ? 'The hub starts it on the first of these computers that has room. It works in that computer\'s own copy of the project.' : `The hub starts it by itself${when.value === 'queue' ? '' : ' once that one is done'}, when a place is free${mode() === 'edit' ? ' and nobody else is changing files there' : ''}. The hub must be running then.`
    if (!who.options.length) note.textContent = `No AI there can ${mode() === 'read' ? 'be held to only reading' : 'change files'}.`
  }
  let id = newId() // the same id until it has started: pressing twice cannot start two
  const start = button('Start', async () => {
    const { m, cwd, any: same } = target()
    if (!what.value.trim() || !(m || same)) { say.className = 'msg bad'; say.textContent = what.value.trim() ? 'Choose a folder' : 'Write what should be done'; (what.value.trim() ? where : what).focus(); return }
    if (waits()) {
      const mine = panels
      if (await act({ do: 'queue', id, agent: who.value, machine: m?.id || '', cwd: m ? cwd : '', name: same || '', mode: mode(), prompt: what.value, from: when.value === 'queue' ? '' : when.value }, say, start)) { id = newId(); if (panels !== mine || !$('panel').open) return; goTo('tasks'); pick.type = pick.machine = null; $('panel').close(); draw() }
      return
    }
    const now = clash(); if (now && now !== seen) { seen = now; say.className = 'msg ask'; say.textContent = 'Someone else has begun to work there. Press again to start anyway'; return }
    const mine = panels
    if (await act({ ...(from ? { do: 'handoff', source: from.source, from: from.id } : { do: 'start', cwd }), machine: m.id, id, agent: who.value, mode: mode(), prompt: what.value, anyway: now ? 'yes' : undefined }, say, start)) { id = newId(); if (panels !== mine || !$('panel').open) return; goTo('tasks'); pick.type = pick.machine = null; $('panel').close(); draw() }
  }, 'go-btn')
  const changed = () => { explain(); seen = clash() }
  where.onchange = () => { const any = !!target().any; when.options[0].disabled = any; if (any && when.value === 'now') when.value = 'queue'; agentsFor(); changed() }; when.onchange = changed; who.onchange = explain; for (const r of modes.querySelectorAll('input')) r.onchange = where.onchange
  agentsFor(); if (from && target().m) who.value = suggested({ ...target().m, canStart: target().m.canStart.filter(fits) }, from.review ? [] : [from.agent]) || who.value
  changed()
  const gets = from && el('p', 'dim', `It gets what you asked ${from.agent}, the last answer, and which files changed, along with this text. All of that goes to the service of the agent you choose.${from.source === 'tasks' ? '' : ` ${from.agent}'s own window stays open; do not go on in it at the same time.`}`)
  panel(from ? `${from.review ? 'Have it fixed' : 'Hand over'}: ${from.title}` : 'New task', from && el('p', '', `${folder(from.cwd)} on ${M.get(from.machine)?.name || from.machine}`), ...field('What should be done', what), ...(from ? [] : field('Folder', where)), ...field('Agent', who), gets, modes, note, ...(from ? [] : [...field('When', when), turn]), warn, el('div', 'acts', start), say); what.focus()
}

/** The form that has other agents look at the changes in a checkout. */
function openReview(w) {
  const m = M.get(w.machine), has = m && toReview(m, w.cwd); if (!has) return
  const pickBox = (type, name, v, label, on) => { const r = el('input'); r.type = type; r.name = name; r.value = v; r.checked = on; return el('label', '', r, ` ${label}`) }
  const by = [w.agent, ...workers(m, w.cwd)], first = suggested({ ...m, canStart: m.canStart.filter((a) => aiOf(m, a)?.reads !== false) }, by)
  const who = el('fieldset', '', el('legend', '', 'Who should review'), ...m.canStart.filter((a) => aiOf(m, a)?.reads !== false).map((a) => pickBox('checkbox', 'who', a, `${agentOption(m, a).textContent}${by.includes(a) ? ', which worked on this' : ''}`, a === first)))
  const scope = el('fieldset', '', el('legend', '', 'What to review'), pickBox('radio', 'scope', 'uncommitted', `What is not committed (${count(has.changed, 'file', 'files')})`, !!has.changed), pickBox('radio', 'scope', 'all', 'Everything not merged yet, commits too', !has.changed))
  scope.querySelector('input').disabled = !has.changed
  const ask = el('textarea'), say = el('div', 'msg'), warn = el('p', 'ask'), group = newId(), ids = new Map(); ask.rows = 3; ask.maxLength = 4000; say.setAttribute('role', 'status'); warn.setAttribute('role', 'status')
  const at = writersIn(m, w.cwd); warn.textContent = at.length ? `${at.map((s) => s.agent).join(' and ')} may be changing files there now. The review is of the files as they are when you start it.` : ''
  const go = button('Start review', async () => {
    const chosen = [...who.querySelectorAll('input:checked:not(:disabled)')], mine = panels, wrong = []
    if (!chosen.length) { say.className = 'msg bad'; say.textContent = 'Choose who should review'; return }
    for (const box of chosen) {
      const a = box.value; if (!ids.has(a)) ids.set(a, newId())
      if (await act({ do: 'review', machine: w.machine, id: ids.get(a), agent: a, cwd: w.cwd, scope: scope.querySelector('input:checked').value, prompt: ask.value, group }, say, go)) { box.checked = false; box.disabled = true } else wrong.push(`${a}: ${say.textContent}`)
      if (panels !== mine || !$('panel').open) return
    }
    if (wrong.length) { say.className = 'msg bad'; say.textContent = `Not started. ${wrong.join('. ')}`; return }
    goTo('tasks'); pick.type = pick.machine = null; $('panel').close(); draw()
  }, 'go-btn')
  panel(`Review ${w.title}`, el('p', '', `${folder(has.path)} on ${m.name}`), who, scope, ...field('Look most of all at (optional)', ask), el('p', 'dim', 'Each one gets the changes as text and can only read. They go to that agent\'s service. Files that usually hold keys or passwords are named, not passed on.'), warn, el('div', 'acts', go), say); who.querySelector('input').focus()
}

// The notes that a project keeps for every agent.
const notesOf = (m) => data(m, 'notes')?.items || []
const mayNote = (m) => !!(m?.online && m.canStart && fresh(m, 'notes'))
function openNotes(machine, path) {
  const find = () => { const m = machines().find((x) => x.id === machine); return { m, n: m && notesOf(m).find((x) => x.path === path) } }, first = find(); if (!first.n) return
  const text = el('textarea', 'long'), say = el('div', 'msg'), top = el('div'), low = el('div'), box = el('div', '', ...field('What every agent should know', text)); say.setAttribute('role', 'status'); text.maxLength = 20000; text.spellcheck = false
  let had = null // the file's text as it was put in the box, and its mark
  const same = (a, b) => a.trimEnd() === b.trimEnd(), send = async (body, b, done) => { if (await act({ machine, cwd: path, ...body }, say, b)) say.textContent = done }
  const take = (n) => { had = { text: n.text, mark: n.mark }; text.value = n.text }
  const start = button('Start notes', () => send({ do: 'notes', prompt: '', from: '' }, start, 'Made'), 'go-btn'), save = button('Save', () => send({ do: 'notes', prompt: text.value, from: had.mark }, save, 'Saved'), 'go-btn')
  const load = button('Show the file as it is now', () => { const { n } = find(); if (n?.text != null) { take(n); say.textContent = ''; live() } }), tell = button('Tell chats in VS Code too', () => send({ do: 'tell' }, tell, 'Added'))
  function live() {
    const { m, n } = find(), may = mayNote(m), none = n && n.text === null
    if (n && !none && (!had || had.mark !== n.mark) && (!had || same(text.value, had.text) || same(text.value, n.text))) { if (had && same(text.value, n.text)) had = { text: n.text, mark: n.mark }; else take(n) }
    const moved = !!had && !!n && n.mark !== had.mark
    box.hidden = !had; text.readOnly = !may || !!n?.long; save.hidden = !had; save.disabled = !may || moved || !!n?.long || same(text.value, had?.text || ''); load.hidden = !moved || none; start.hidden = !none || !!had; start.disabled = !may; tell.hidden = !n || none || n.told.length === 2; tell.disabled = !may
    refill(top, [none && !had, moved, may, n?.long, m?.online, !!n], () => [
      !n ? el('p', 'ask', 'The hub does not see this project now.') : null,
      none && !had ? el('p', '', 'Notes are one file, AGENT-NOTES.md, in the project\'s folder. Every task the hub starts there gets it, whichever agent does the work, and agents that may change files add to it. Starting makes that file. Commit it like any other, so it reaches your other computers and branches.') : null,
      moved ? el('p', 'ask', none ? 'The file is gone. Your text is still here to copy.' : 'The file has changed since you began. Your text is still here; copy what you need before you load the new one.') : null,
      n?.long ? el('p', 'ask', 'These notes are too long to be changed here, and agents get only the first part. Shorten the file itself.') : null,
      n && !may ? el('p', 'dim', m.online && !m.canStart ? 'To change notes here, set "allowStart": true in collector.json on that computer.' : 'They can be changed when that computer answers.') : null])
    refill(low, [n?.told, none], () => !n || none ? [] : [el('h3', '', 'Chats you open yourself'), el('p', 'dim', n.told.length === 2 ? 'CLAUDE.md and AGENTS.md in this project point to the notes, so Claude, Codex and Mistral are told to read them.' : `Those know nothing of the notes until ${n.told.length ? `${n.told[0] === 'CLAUDE.md' ? 'AGENTS.md' : 'CLAUDE.md'} points` : 'CLAUDE.md (Claude) and AGENTS.md (Codex, Mistral) point'} to them. The button adds one line there, and makes the file if it is missing.`)])
  }
  text.oninput = live
  panel(`Notes: ${first.n.project}`, el('p', 'dim', `${path}${M.size > 1 ? ` on ${first.m.name}` : ''}`), top, box, el('div', 'acts', start, save, load), say, low, el('div', 'acts', tell)); $('panel').className = 'wide'; shown = { live }; live()
}

// Chats that hand out work to other agents.
const ALLOW = [['off', 'Nothing'], ['read', 'Work that only reads'], ['edit', 'Work that may change files']], LINK = { on: 'Connected', old: 'Connected to another copy of Swarm', off: 'Not connected' }
const SERVER = { ollama: 'Ollama', lmstudio: 'LM Studio' }
let teamSaid = null // what the last press on this page came to: [tone, text]
async function teamAsk(body, control, done) {
  teamSaid = ['dim', 'One moment']; if (control) control.disabled = true; draw()
  let r; try { r = await tellHub(body) } catch { r = { error: 'The hub is not answering. Look whether it happened before you try again' } }
  teamSaid = r.error ? ['bad', r.error] : ['go', done]; if (control) control.disabled = false; teamTry += 1; draw()
}
let teamTry = 0 // drawn again after each press, so that a choice that was refused goes back
let stopSure = 0

let began = 0 // when the update was begun that this page waits for, here or on another page
/** A newer Swarm: what is new in it, and the button that gets it. This page loads itself again once the new one runs. */
function openUpdate() {
  if (began && !net?.update?.updating && net?.update?.did?.at >= began) began = 0
  const detail = el('div'), acts = el('div', 'acts'), say = el('div', 'msg'); say.setAttribute('role', 'status')
  const go = button('Update', async () => { const at = Date.now(); if (await act({ do: 'update', id: net.update.sha }, say, go)) { began = at; say.textContent = '' } live() }, 'go-btn')
  acts.append(go)
  const live = () => {
    const u = net?.update; if (u?.updating) began ||= Date.now() - 10000
    const late = began && Date.now() - began > 180000, failed = u?.did?.error && (began ? u.did.at >= began : u.did.to === u.latest) ? u.did.error : late ? 'It is not known how it went. Try again, or run "swarm update" in a terminal' : null, busy = !failed && began > 0
    go.disabled = busy || !u?.latest || !!u.stop; go.textContent = failed ? 'Try again' : 'Update'; go.hidden = !u?.latest || !!u.stop
    refill(detail, [u?.latest, u?.news, u?.stop, busy, failed], () => !u?.latest ? [el('p', '', 'There is no newer version now.')] : [
      el('p', 'dim', `This is ${net.version}`), failed ? el('p', 'bad', failed) : null, busy ? el('p', 'go', 'Getting it. Swarm restarts, and this page comes back by itself, mostly within a minute. Running tasks go on.') : null, u.stop ? el('p', 'ask', u.stop) : null,
      ...u.news.flatMap((n) => [el('h3', '', u.news.length > 1 ? `New in ${n.version}` : 'What is new'), el('ul', '', ...n.lines.map((l) => el('li', '', l)))]),
      busy || u.stop ? null : el('p', 'dim', 'Swarm restarts for this, and running tasks go on. If the new version does not start, this one comes back. Update your other computers too: "swarm update" in a terminal there.')])
  }
  panel(`Swarm ${net?.update?.latest || ''}`.trim(), detail, acts, say); shown = { live }; live()
}
$('update').onclick = openUpdate

// Alerts on a phone.
$('phone').onclick = () => {
  const top = el('div'), low = el('div'), acts = el('div', 'acts'), say = el('div', 'msg'), boxes = el('fieldset'); say.setAttribute('role', 'status')
  const ask = (body, b, done = '') => act({ do: 'phone', ...body }, say, b).then((ok) => { if (ok) say.textContent = done })
  const on = button('Turn on', () => ask({ what: 'on' }, on), 'go-btn'), off = button('Turn off', () => ask({ what: 'off' }, off)), test = button('Send a test', () => ask({ what: 'test' }, test, 'Sent. It should be on your phone in a moment'), 'go-btn')
  const ticks = [['titles', 'Say what the work is called'], ['done', 'Also tell me when a task is done'], ['always', 'Also when I am at this computer']].map(([k, label]) => { const i = el('input'); i.type = 'checkbox'; i.value = k; i.onchange = () => ask({ what: 'set', options: ticks.filter((x) => x.checked).map((x) => x.value).join() }, i); boxes.append(el('label', '', i, ` ${label}`)); return i })
  acts.append(on, test, off)
  let was
  const live = () => {
    const p = net?.phone, sig = JSON.stringify([p?.titles, p?.done, p?.always])
    on.hidden = !!p; off.hidden = test.hidden = boxes.hidden = !p; if (p && sig !== was) for (const i of ticks) i.checked = p[i.value]; was = sig
    refill(top, [p?.topic, p?.server], () => p ? [el('p', '', '1. Install the app "ntfy" on your phone. It is free and needs no account.'), el('p', '', `2. In the app, subscribe to this topic${p.server === 'https://ntfy.sh' ? '' : ` on the server ${p.server}`}:`), command(p.topic), el('p', '', '3. Send a test.'), el('p', 'dim', 'Whoever knows the topic can read these alerts, so keep it as you would a password. Turning alerts off and on again gives a new one.')]
      : [el('p', '', 'Your phone can tell you when an agent needs you and you are away from this computer: a question, a failure, one that may be stuck, or a plan that is nearly used up.'), el('p', '', 'The alerts pass through ntfy.sh, a free service. They say which agent, what is up and on which computer. What the work is called is left out unless you allow it, and what an agent said is never sent.'), el('p', 'dim', 'Nothing is sent until you turn this on.')])
    refill(low, [p?.last, p?.last && ago(p.last.at), !!p, p?.unsure], () => p ? [p.unsure ? el('p', 'bad', 'This Mac does not say whether you are at it, so alerts are waiting. Tick the last box to get them anyway.') : null, el('p', p.last?.error ? 'bad' : 'dim', !p.last ? 'Nothing was sent yet' : p.last.error ? `The last one, ${past(p.last.at)}, was not sent. ${p.last.error}` : `Last sent ${past(p.last.at)}`)] : [])
  }
  panel('Phone alerts', top, acts, say, boxes, low); shown = { live }; live()
}

// The computers, what is on the network, and the other hubs here.
const words = (label, value = '') => { const i = el('input'); i.type = 'text'; i.value = value; i.maxLength = 200; i.autocapitalize = 'off'; i.spellcheck = false; return [i, field(label, i)] }
const meters = (h) => h.meters.length ? el('div', 'meters', ...h.meters.flatMap(([name, part, text]) => { const f = el('div', `fill${part >= 95 && name !== 'Processor' ? ' full' : ''}`); f.style.width = `${Math.min(100, Math.max(2, part))}%`; return [el('span', '', name), el('div', 'track', f), el('span', '', text)] })) : null
const busy = (m) => { const open = sess(m).filter((s) => !s.over); return `${count(open.filter((s) => s.state === 'working').length, 'agent', 'agents')} working, ${count(open.length, 'open session', 'open sessions')}` }
const stationNow = (key) => {
  const c = stations(machines(), net).find((x) => x.key === key), i = c ? null : net?.items.find((x) => `found|${x.id}` === key && !x.machine)
  return c || (i ? { key, id: i.id, name: i.name || i.address || i.host, state: 'found', item: i } : undefined) // not one that looks like a computer
}
function fillStation(e, c) {
  e.card = c; e.className = `card${c.col === 'off' ? ' off' : ''}`
  const m = c.machine, i = c.item, h = m && c.col === 'on' ? health(m, net?.version) : null, when = m ? (c.col === 'off' && m.lastSeen ? `seen ${ago(m.lastSeen)}` : '') : ''
  refill(e, [c.state, c.name, when, h, m && busy(m), m?.error, i, m?.agents], () => [el('div', 'top', el('span', TONE[c.state] || (c.state === 'offline' ? 'bad' : ''), c.state), el('span', '', when)), el('b', '', c.name),
    ...(h ? [el('div', 'sub', h.facts.join(' · ')), meters(h), el('div', 'sub', busy(m)), ...h.wrong.map((w) => el('div', 'warn', w))]
      : m ? [el('div', 'sub', m.off ? 'Not watched until you connect it again' : m.error || 'Waiting for its first word')]
        : [el('div', 'sub', i.problem && !i.checking ? i.problem : [i.address, ...i.services].filter(Boolean).join(' · ')), i.problem && !i.checking ? el('div', 'warn', i.todo) : null])])
}
const stationItem = (c) => ({ key: c.key, fill: (e) => fillStation(e, c), make: () => {
  const e = el('article'); e.tabIndex = 0; e.setAttribute('role', 'button')
  e.onclick = () => openStation(e.card); e.onkeydown = (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); openStation(e.card) } }
  return e
} })
const command = (text) => { const b = button('Copy', async () => { try { await navigator.clipboard.writeText(text); b.textContent = 'Copied' } catch { b.textContent = 'Select it and copy' } }); return el('div', '', el('div', 'do', text), b) }
/** The form that connects a computer. `id` gives the found item's id, or what was typed. */
function joinForm(id, name, own) {
  const [who, whoField] = words('User name on it (if not the same as here)'), [as, asField] = words('Name on the board', name), say = el('div', 'msg'); say.setAttribute('role', 'status')
  const go = button('Connect', async () => { if (await act({ do: 'connect', id: id(), user: own ? '' : who.value.trim(), name: as.value.trim() }, say, go)) { say.textContent = own ? '' : 'Checking it. This can take half a minute' } }, 'go-btn')
  return { go, say, box: el('div', '', ...(own ? [] : whoField), ...asField, el('div', 'acts', go), say) }
}
function openStation(c) {
  const detail = el('div'), acts = el('div'), own = c.id === 'this', form = c.item ? joinForm(() => c.id, own ? c.name.replace(/\..*$/, '') : c.item.name || c.name, own) : null
  const say = el('div', 'msg'); say.setAttribute('role', 'status')
  let sure = false
  const off = button('Disconnect', () => act({ do: 'off', id: c.id }, say, off)), on = button('Connect', () => act({ do: 'on', id: c.id }, say, on), 'go-btn')
  const gone = button('Remove from this hub', async () => { if (!sure) { sure = true; gone.textContent = 'Press again to remove'; return } const mine = panels; if (await act({ do: 'remove', id: c.id }, say, gone) && panels === mine) $('panel').close() })
  acts.append(...(form ? [form.box] : [el('div', 'acts', off, on, gone), say]))
  let last = ''
  const live = () => {
    const now = stationNow(c.key), m = now?.machine, i = now?.item, h = m ? health(m, net?.version) : null
    if (form) { form.box.hidden = !i; form.go.disabled = !!i?.checking; form.go.textContent = i?.checking ? 'Checking' : i?.problem ? 'Try again' : 'Connect'; if (last === 'checking' && i && !i.checking) form.say.textContent = '' } else { off.hidden = !m || m.off; on.hidden = !m?.off; gone.hidden = !m }
    last = i?.checking ? 'checking' : ''
    refill(detail, [now?.state, h, m && busy(m), m?.error, m?.agents, m?.canStart, i], () => {
      if (!now) return [el('p', 'go', form ? 'It is now one of this hub\'s computers.' : 'It is no longer one of this hub\'s computers.')]
      if (i) return [el('div', TONE[now.state] || 'dim', now.state), own ? el('p', '', 'The computer this hub runs on. Connect it to see the sessions here.') : el('p', '', [i.kind, i.address, i.host !== i.address ? i.host : ''].filter(Boolean).join(' · ')),
        i.services.length ? el('p', 'dim', `Offers: ${i.services.join(', ')}`) : null,
        ...(i.checking ? [el('p', '', 'Trying its SSH login, then looking for Node and Swarm on it.')] : i.problem ? [el('p', '', i.problem), el('p', 'ask', i.todo), i.run ? command(i.run) : null] : own ? [] : [el('p', '', 'To connect it, the hub logs in over SSH with your key. It needs remote login turned on, Node, and this folder. If something is missing, the card says what to do.')])]
      return [el('div', TONE[now.state] || (now.state === 'offline' ? 'bad' : 'dim'), now.state), el('p', 'dim', m.type === 'local' ? 'The computer this hub runs on' : m.to ? `Reached over SSH as ${m.to}` : 'Reached with a command of your own'),
        m.off ? el('p', '', 'The hub does not watch it until you connect it again. Agents on it are not affected.') : !m.online ? el('p', '', m.error || 'Connecting') : null,
        ...(h && m.online ? [el('p', '', h.facts.join(' · ')), meters(h), ...h.wrong.map((w) => el('p', 'warn', w)), el('p', '', busy(m)), el('p', '', m.agents.length ? `Agents: ${m.agents.join(', ')}` : 'No agents were found in VS Code there'), el('p', 'dim', m.canStart ? `The hub may start: ${m.canStart.join(', ') || 'none that were found'}` : 'The hub may only watch here. To start tasks, set "allowStart": true in collector.json on it')] : [])]
    })
  }
  panel(c.name, detail, acts); shown = { key: c.key, live }; live()
}
function openAdd() {
  const [host, hostField] = words('Its name or address'); host.placeholder = 'my-laptop.local'
  const form = joinForm(() => host.value.trim(), '', false), after = el('div')
  panel('Add a computer', el('p', '', 'Use the name you would give to ssh. The hub logs in with your key and checks what it needs.'), ...hostField, form.box, after)
  let last = ''
  shown = { live: () => { const id = host.value.trim(), i = net?.items.find((x) => x.id === id); if (id !== last) { last = id; form.say.textContent = '' } form.go.disabled = !!i?.checking; if (i && !i.checking && (i.problem || i.machine)) { form.say.textContent = ''; refill(after, [i.problem, i.machine], () => i.problem ? [el('p', '', i.problem), el('p', 'ask', i.todo), i.run ? command(i.run) : null] : [el('p', 'go', 'It is now one of this hub\'s computers.')]) } else refill(after, [], () => []) } }
  host.oninput = () => fillPanel([]); host.focus()
}
function openHubs() {
  const list = el('div'), say = el('div', 'msg'), [name, nameField] = words('Name of a new hub'); say.setAttribute('role', 'status'); name.placeholder = 'work'
  const fill = (hubs) => list.replaceChildren(...hubs.map((h) => {
    const link = el('a', 'go', 'Open'); link.href = `http://localhost:${h.port}`; link.target = '_blank'; link.rel = 'noopener'
    const start = h.running ? null : button('Start', () => ask({ do: 'hub', name: h.name }, start))
    return el('div', 'hub', el('div', '', el('b', '', h.name || 'Main hub'), el('div', 'dim', h.here ? 'You are looking at it' : h.running ? `Running at localhost:${h.port}` : 'Not running')), h.here ? null : h.running ? link : start)
  }))
  const ask = async (body, b) => { const mine = panels; b.disabled = true; say.className = 'msg dim'; say.textContent = 'One moment'; let r; try { r = await tellHub(body) } catch { r = { error: 'The hub is not answering' } } b.disabled = false; if (panels !== mine) return; say.className = 'msg bad'; say.textContent = r.error || ''; if (r.hubs) { fill(r.hubs); if (b === make && body.name === name.value.trim()) name.value = '' } }
  const make = button('Make it', () => { if (!name.value.trim()) { say.className = 'msg bad'; say.textContent = 'Give it a name'; name.focus(); return } ask({ do: 'hub', name: name.value.trim() }, make) }, 'go-btn')
  panel('Separate hubs', el('p', '', 'Each hub has its own computers, settings and page. Put a computer in one hub only, and the hubs show nothing of each other.'), list, ...nameField, el('div', 'acts', make), say); ask({ do: 'hubs' }, make)
}
const tool = (key, label, f, more = {}) => ({ key, make: () => button('', () => {}), fill: (b) => { b.textContent = label; b.onclick = f; b.disabled = !!more.off; b.className = more.main ? 'go-btn' : '' } })
const remark = (key, text, tone = 'dim') => ({ key, make: () => el('span'), fill: (e) => { e.className = tone; if (e.textContent !== text) e.textContent = text } })
let refused = '' // why the last button here did nothing
const request = async (what) => { let r; try { r = await tellHub({ do: what }) } catch { r = { error: 'The hub is not answering' } } refused = r.error || ''; draw() }
const past = (t) => ago(t).replace(/^now$/, 'just now').replace(/(min|h|d)$/, '$1 ago')
function drawTools(view) {
  $('tools').hidden = view !== 'Computers' && view !== 'Network'; if ($('tools').hidden) return
  if (!net) { sync($('tools'), [remark('wait', 'Connecting')]); return }
  const stopped = !!net.busy || !hubUp(), wrong = net.problem || refused, bad = wrong ? [remark('bad', wrong, 'bad')] : []
  if (view === 'Computers') { sync($('tools'), [tool('look', 'Look for computers', () => request('look'), { off: stopped }), tool('add', 'Add by name', openAdd), tool('hubs', 'Separate hubs', openHubs), remark('state', net.busy ? 'Looking for computers' : net.looked ? `Last looked ${past(net.looked)}. To find more, scan under Network` : ''), ...bad]); return }
  const where = net.ranges.map((r) => `${r.name}${r.part ? ' (the part around this computer)' : ''}`).join(' and '), size = net.ranges.reduce((n, r) => n + r.count, 0)
  sync($('tools'), [tool('scan', 'Scan the network', () => request('scan'), { off: stopped, main: true }), remark('state', net.busy === 'scan' ? `Scanning${net.total ? `: ${net.done.toLocaleString()} of ${net.total.toLocaleString()} addresses` : ''}` : net.busy ? 'Looking' : `${net.scanned ? `Last scan ${past(net.scanned)}. ` : 'Not scanned yet; this is what was seen without a scan. '}${size ? `A scan tries each of the ${size.toLocaleString()} addresses of ${where}. Only scan a network you are allowed to scan` : ''}`), ...bad])
}
const KINDS = ['Computer', 'Router', 'Printer', 'TV or speaker', 'Phone or tablet', 'Home device', 'Unknown']
function drawNetwork() {
  const list = [...(net?.items || [])].sort((a, b) => (KINDS.indexOf(a.kind) + 99) % 99 - (KINDS.indexOf(b.kind) + 99) % 99 || (a.address || a.host).localeCompare(b.address || b.host, undefined, { numeric: true }))
  sync($('found'), list.map((i) => ({ key: i.id, make: () => el('tr'), fill: (tr) => refill(tr, [i, ago(i.at)], () => {
    const act = i.machine ? el('span', 'go', 'In this hub') : i.checking ? el('span', 'dim', 'Checking') : !['Computer', 'Unknown'].includes(i.kind) && !i.problem ? '' : button(i.problem ? 'Needs setup' : 'Connect', () => { goTo('computers'); const c = stationNow(`found|${i.id}`); if (c) openStation(c) })
    return [i.name || 'No name given', i.address || i.host, i.kind, i.services.join(', '), ago(i.at), act].map((x) => el('td', '', x))
  }) })))
}

// The other sections.
const table = (heads, rows, nums = []) => el('table', '', el('tr', '', ...heads.map((h, i) => el('th', nums.includes(i) ? 'n' : '', h))), ...rows.map((r) => el('tr', '', ...r.map((c, i) => el('td', nums.includes(i) ? 'n' : '', c instanceof Node ? c : String(c ?? ''))))))
const toned = (s) => el('span', TONE[s] || 'dim', s)
const old = (m, ...src) => src.some((s) => m.sources[s] && !fresh(m, s)) ? el('div', 'ask', `${m.name}: last known, not live`) : ''
const unread = (m, src) => [m.sources[src]?.error, ...(data(m, src)?.problems || [])].filter(Boolean).map((x) => el('div', 'bad', `Could not be read on ${m.name}: ${x}`))
/** A computer's sessions and tasks, each once. Old readings say so in their state. */
function sess(m) {
  const own = new Set(sessions(m, 'tasks').map((t) => t.session))
  return AGENTS.flatMap((x) => sessions(m, x).filter((s) => x === 'tasks' || !own.has(s.id)).map((s) => ({ ...s, over: ['done', 'stopped', 'failed'].includes(s.state), state: fresh(m, x) || s.state === 'done' ? s.state : `last known: ${s.state}` })))
}
function projects(all) {
  const P = new Map(), get = (n) => { if (!P.has(n)) P.set(n, { name: n, open: 0, work: 0, dirty: 0, at: 0 }); return P.get(n) }
  const repoFor = (m, cwd) => (data(m, 'git')?.items || []).find((r) => r.trees.some((t) => same(cwd) === same(t.path) || same(cwd).startsWith(`${same(t.path)}/`)))?.name || folder(cwd)
  for (const m of all) {
    for (const r of fresh(m, 'git') ? data(m, 'git').items : []) get(r.name).dirty += r.trees.filter((t) => t.changed || t.ahead).length
    for (const s of sess(m)) { const p = get(repoFor(m, s.cwd)); if (!s.over) p.open += 1; if (s.state === 'working') p.work += 1; p.at = Math.max(p.at, s.at || 0) }
  }
  return [...P.values()].sort((a, b) => b.at - a.at)
}
/** The part of Settings about new versions. */
function updateLines() {
  const u = net?.update; if (!u) return []
  const own = el('input'), look = button('Check now', () => teamAsk({ do: 'newest' }, look, 'Looked just now')), at = u.did && !u.did.error && u.did.to === net.version ? `This is ${net.version}, put in place ${past(u.did.at)}.` : `This is ${net.version}.`
  own.type = 'checkbox'; own.checked = u.on; own.id = 'f-updates'; own.onchange = () => teamAsk({ do: 'updates', options: own.checked ? 'on' : 'off' }, own, 'Saved'); look.disabled = u.busy
  const l = el('label', '', own, ' Look for a new version once a day'); l.htmlFor = own.id
  return [el('h3', '', 'New versions'), el('p', u.latest ? 'go' : '', u.latest ? `Swarm ${u.latest} is there. This is ${net.version}.` : u.error || !u.checked ? at : `${at} It is the newest.`), u.error ? el('p', 'ask', `The last look did not work. ${u.error}`) : '',
    el('div', 'acts', u.latest ? button('See what is new', openUpdate, 'go-btn') : null, look), el('div', 'setting', l),
    el('p', 'dim', `Swarm asks the place it was cloned from, mostly GitHub, and sends nothing about you or your work. Nothing is put in until you press Update.${u.checked ? ` Last looked ${past(u.checked)}.` : ''}`)]
}
const PAGES = {
  Agents: (all) => [el('div', 'dim', 'Every AI that can work for you, on each computer. Standard ones are found by themselves once they are installed. You can add models that run on your own computer, and any other AI that has a command.'), teamSaid ? el('div', teamSaid[0], teamSaid[1]) : '', ...all.filter((m) => !m.off).flatMap((m) => {
    const list = sess(m), open = list.filter((s) => !s.over).sort((a, b) => b.at - a.at), ai = data(m, 'ai'), may = !!(m.online && m.canStart && fresh(m, 'ai')), n = (name, of) => of.filter((s) => s.agent === name).length || ''
    const link = (a) => { const x = el('a', '', 'How to install'); x.href = a.install; x.target = '_blank'; x.rel = 'noopener noreferrer'; return x }
    const drop = (a) => { const b = button('Take out', () => teamAsk({ do: 'dropai', machine: m.id, agent: a.name }, b, `${a.name} was taken out. The model or program itself is still on ${m.name}`)); b.disabled = !may; return b }
    const plus = (x) => { const taken = (ai?.items || []).map((a) => a.name.toLowerCase()), base = x.model.split('/').pop().slice(0, 30), name = taken.includes(base.toLowerCase()) ? `${base} ${x.server}` : base, b = button('Add', () => teamAsk({ do: 'addai', machine: m.id, agent: name, source: x.server, options: x.model }, b, `${name} was added. You can give it work now`)); b.disabled = !may; return b }
    const rows = ai ? ai.items.map((a) => [a.name, a.kind === 'model' ? `Model on this computer: ${a.detail}` : a.kind === 'program' ? `Added: ${a.detail}` : '', el('span', a.state === 'ready' ? 'go' : 'dim', a.state !== 'ready' ? a.kind === 'model' ? 'Needs Codex' : 'Not found' : m.canStart ? a.writes ? 'Ready' : 'Ready, only reads' : 'Found'), n(a.name, list.filter((s) => s.state === 'working')), n(a.name, open), a.kind !== 'standard' ? drop(a) : a.state !== 'ready' && a.install ? link(a) : ''])
      : m.agents.map((a) => [a, '', el('span', m.canStart?.includes(a) ? 'go' : 'dim', m.canStart?.includes(a) ? 'Ready' : 'Found'), n(a, list.filter((s) => s.state === 'working')), n(a, open), ''])
    return [el('h3', all.length > 1 ? 'big' : '', m.name), ...unread(m, 'ai'), old(m, ...AGENTS), table(['AI', '', 'State', 'Working', 'Open', ''], rows, [3, 4]),
      ...(m.online && !m.canStart ? [el('div', 'ask', 'To give them work from here, set "allowStart": true in collector.json on that computer, then restart the hub.')] : []),
      ...(ai ? [el('h3', '', 'Models on this computer'), ai.models.length ? table(['Model', 'In', ''], ai.models.map((x) => [x.model, SERVER[x.server] || x.server, plus(x)])) : el('div', 'dim', ai.items.some((a) => a.kind === 'model') ? 'No others were found' : 'None were found. When Ollama or LM Studio runs there, its models show here.'),
        el('div', 'dim', 'Any other AI with a command is added in a terminal on that computer. "swarm ai" says how.')] : []),
      el('h3', '', 'Open sessions'), open.length ? table(['Session', 'Agent', 'State', 'Last active'], open.map((s) => [s.title, s.agent, toned(s.state), ago(s.at)])) : el('div', 'dim', 'None')]
  })],
  Usage: (all) => {
    const big = (n) => n >= 1e9 ? `${(n / 1e9).toFixed(1)} B` : n >= 1e6 ? `${(n / 1e6).toFixed(1)} M` : n >= 1e3 ? `${Math.round(n / 1e3)} K` : String(n)
    const bar = (n) => { const f = el('div', `fill${n >= 90 ? ' full' : ''}`), t = el('div', 'track wide', f); f.style.width = `${Math.min(100, Math.max(n, 1))}%`; return t }
    return [el('div', 'dim', 'How much of each plan is used, as the agent itself last wrote it down. The hub asks no service, so a figure can be old: "Seen" says how old. More may be used by now.'), ...all.filter((m) => !m.off).flatMap((m) => {
      const items = data(m, 'usage')?.items || [], plans = limits(m), none = items.filter((u) => !u.limits.length).map((u) => u.agent), spent = items.filter((u) => u.tokens)
      return [el('h3', '', all.length > 1 ? `Plan limits on ${m.name}` : 'Plan limits'), ...unread(m, 'usage'), old(m, 'usage'),
        !m.sources.usage ? el('div', 'dim', !m.online ? 'Not connected' : m.reads.includes('usage') ? 'Reading' : 'It has an older Swarm, which does not report this') : plans.length ? table(['Agent', 'Limit', '', 'Used', 'Starts again', 'Seen'], plans.map((l) => [l.agent, l.name.replace(/^./, (x) => x.toUpperCase()) + (l.only ? `, ${l.only} only` : ''), l.used == null ? '' : bar(l.used), l.used == null ? 'Not known yet' : `${l.used}%`, l.used == null ? 'Has started again since' : l.resets ? `in ${until(l.resets)}` : '', l.at ? past(l.at) : '']), [3]) : el('div', 'dim', 'No agent here has written down a limit'),
        none.length ? el('div', 'dim', `${none.join(' and ')} ${none.length === 1 ? 'does' : 'do'} not write down a limit here`) : '',
        ...(spent.length ? [el('h3', '', all.length > 1 ? `Tokens on ${m.name}, last 24 hours` : 'Tokens, last 24 hours'), table(['Agent', 'Sessions', 'New input', 'Input from cache', 'Output'], spent.map((u) => [u.agent + (u.tokens.whole ? ' *' : ''), u.tokens.sessions, big(u.tokens.in), big(u.tokens.cached), big(u.tokens.out)]), [1, 2, 3, 4]), spent.some((u) => u.tokens.whole) ? el('div', 'dim', '* Counted over the whole of each session that was active in that time') : ''] : [])]
    })]
  },
  Insights: (all) => {
    const c = cards(all, Date.now(), null, net?.compactions), by = {}
    for (const x of c.filter((k) => k.kind === 'order')) by[x.state] = (by[x.state] || 0) + 1
    const max = Math.max(1, ...Object.values(by)), g = c.filter((x) => x.col === 'git').sort((a, b) => (a.at || 0) - (b.at || 0)), b = c.filter((x) => x.kind === 'blocker')
    return [...all.map((m) => old(m, 'work', 'git')), el('h3', '', 'Orders by status'), Object.keys(by).length ? table(['Status', 'Orders', ''], Object.entries(by).sort((x, y) => y[1] - x[1]).map(([k, n]) => { const x = el('div', `bar${k === 'held' ? ' hold' : ''}`); x.style.width = `${n / max * 100}%`; return [k, n, x] }), [1]) : el('div', 'dim', 'No orders were read'),
      el('h3', '', 'What is holding work up'), b.length ? table(['Cause', 'Waiting'], b.map((x) => [x.title, x.subs[0]])) : el('div', 'dim', 'Nothing was found'),
      el('h3', '', 'Oldest unfinished git work'), g.length ? table(['Branch or folder', 'State', 'Last commit'], g.slice(0, 8).map((x) => [x.title, x.state, ago(x.at)])) : el('div', 'dim', 'Nothing was found')]
  },
  'Code base': (all) => all.flatMap((m) => [...unread(m, 'git'), old(m, 'git'), ...(data(m, 'git')?.items || []).flatMap((r) => {
    const t = r.trees.filter((x) => x.changed || x.ahead)
    return [el('h3', '', all.length > 1 ? `${r.name} on ${m.name}` : r.name), el('div', 'dim', `${count(r.trees.length, 'checkout', 'checkouts')}, ${count(r.branches.length, 'branch', 'branches')} not merged or not pushed`), ...[r, ...r.trees].filter((x) => x.error).map((x) => el('div', 'bad', `Could not read ${x.name || folder(x.path)}: ${x.error}`)),
      t.length ? table(['Checkout', 'Branch', 'Files changed', 'Not pushed', 'Last commit'], t.map((x) => [folder(x.path), x.branch, x.changed, x.ahead, ago(x.at)]), [2, 3]) : '']
  })]),
  Apps: (all) => [el('div', 'dim', 'Your projects, from the folders agents work in and the repositories found. Counts leave out readings that are not live.'), ...all.map((m) => old(m, ...AGENTS, 'git')),
    table(['Project', 'Working now', 'Open sessions', 'Unfinished checkouts', 'Last agent activity'], projects(all).map((p) => [p.name, p.work, p.open, p.dirty, ago(p.at)]), [1, 2, 3])],
  Notes: (all) => [el('div', 'dim', 'What every agent working on a project should know: decisions, rules, traps and what is left. Each project keeps its own in one file, AGENT-NOTES.md, and every task started here gets it.'), ...all.filter((m) => !m.off).flatMap((m) => {
    const items = [...notesOf(m)].sort((a, b) => (b.at || 0) - (a.at || 0) || a.project.localeCompare(b.project)), open = (n) => button(n.text === null ? 'Start notes' : 'Open', () => openNotes(m.id, n.path))
    const gist = (n) => n.text === null ? el('span', 'dim', 'None yet') : count(n.text.split('\n').filter((x) => x.trim() && !x.startsWith('#')).length, 'line', 'lines')
    return [all.length > 1 ? el('h3', '', m.name) : '', ...unread(m, 'notes'), old(m, 'notes'), items.length ? table(['Project', 'Notes', 'Changed', 'Chats in VS Code are told', ''], items.map((n) => [n.project, gist(n), n.at ? past(n.at) : '', n.text === null ? '' : n.told.length === 2 ? 'Yes' : n.told.length ? `Only by ${n.told[0]}` : 'No', open(n)]))
      : el('div', 'dim', !m.online ? 'Not connected' : !m.reads.includes('notes') ? 'It has an older Swarm, which does not know notes' : fresh(m, 'git') ? 'No projects were found' : 'Still finding your projects')]
  })],
  Teamwork: (all) => [el('div', 'dim', 'Your own Claude and Codex chats can hand out work to the other agents, get the answer back in the same chat, and use the project\'s notes. You ask for it in the chat, for one: "have Codex build this and Mistral check it". Everything shows on the board.'), teamSaid ? el('div', teamSaid[0], teamSaid[1]) : '', ...all.filter((m) => !m.off).flatMap((m) => {
    const d = data(m, 'team'), may = !!(m.online && m.canStart && fresh(m, 'team')), lately = sessions(m, 'tasks').filter((t) => t.from?.kind === 'asked'), on = d?.links.some((l) => l.state === 'on')
    const head = all.length > 1 ? [el('h3', 'big', m.name)] : []
    if (!d) return [...head, el('div', 'dim', !m.online ? 'Not connected' : !m.reads.includes('team') ? 'It has an older Swarm, which does not know teamwork' : 'Reading')]
    const linker = (l) => { const b = button(l.state === 'on' ? 'Disconnect' : 'Connect', () => teamAsk({ do: 'link', machine: m.id, agent: l.agent, options: l.state === 'on' ? 'off' : 'on' }, b, l.state === 'on' ? `${l.agent}'s new chats no longer have the tools` : `Done. ${l.agent} has the tools in every new chat. A chat that is open now does not have them yet`)); b.disabled = !may; return b }
    const chooser = (p) => { const s = el('select', '', ...ALLOW.map(([v, label]) => { const o = el('option', '', label); o.value = v; return o })); s.value = p.may || 'off'; s.disabled = !may; s.setAttribute('aria-label', `What chats may hand out in ${p.project}`); s.onchange = () => teamAsk({ do: 'team', machine: m.id, cwd: p.path, options: s.value }, s, s.value === 'off' ? `Nothing more is handed out in ${p.project}. What runs now goes on` : `Chats in ${p.project} may now hand out ${s.value === 'edit' ? 'work that may change files' : 'work that only reads'}`); return s }
    const opener = (t) => button('Open', () => { const c = boardNow().find((k) => k.task?.id === t.id); if (c) openCard(c) })
    const halt = button(stopSure === m.id ? 'Press again to stop it all' : 'Stop all handed-out work', () => { if (stopSure !== m.id) { stopSure = m.id; draw(); return } stopSure = 0; teamAsk({ do: 'halt', machine: m.id }, halt, 'It is being stopped, and every project is set back to Nothing') }); halt.disabled = !m.online
    const handed = lately.length || d.items.some((p) => p.may) || on ? [el('h3', '', 'Handed out lately'), lately.length ? table(['Work', 'From', 'To', 'State', 'Last active', ''], lately.slice(0, 20).map((t) => [t.title, t.from.agent, t.agent, toned(t.state), past(t.at), opener(t)])) : el('div', 'dim', 'Nothing yet'), el('div', 'acts', halt)] : []
    if (m.online && !m.canStart) return [...head, el('div', 'ask', 'To use this, set "allowStart": true in collector.json on that computer, then restart the hub.'), ...handed]
    return [...head, ...unread(m, 'team'), old(m, 'team'),
      el('h3', '', '1. Connect your chats'), d.links.length ? table(['Agent', 'Its chats', ''], d.links.map((l) => [l.agent, el('span', l.state === 'on' ? 'go' : l.state === 'old' ? 'ask' : 'dim', LINK[l.state] || l.state), linker(l)])) : el('div', 'dim', 'Claude or Codex was not found here'), el('div', 'dim', 'This adds the tools to that agent\'s own settings. Mistral can be given work, but cannot hand it out yet.'),
      el('h3', '', '2. Choose what they may hand out'), d.items.length ? table(['Project', 'Chats there may hand out'], [...d.items].sort((a, b) => !!b.may - !!a.may || a.project.localeCompare(b.project)).map((p) => [p.project, chooser(p)])) : el('div', 'dim', fresh(m, 'git') ? 'No projects were found' : 'Still finding your projects'),
      ...handed]
  })],
  /** How chats and projects come to the message board. Shown in that section. */
  Setup: (all) => [teamSaid ? el('div', teamSaid[0], teamSaid[1]) : '', ...all.filter((m) => !m.off).flatMap((m) => {
    const d = data(m, 'board'), may = !!(m.online && m.canStart && fresh(m, 'board')), head = all.length > 1 ? [el('h3', 'big', m.name)] : []
    if (m.online && m.reads.length && !m.reads.includes('board')) return [...head, el('div', 'dim', 'It has an older Swarm, which does not know the message board. Update the folder there')]
    if (m.online && !m.canStart) return [...head, el('div', 'ask', 'To use this, set "allowStart": true in collector.json on that computer, then restart the hub.')]
    if (!d) return [...head, el('div', 'dim', m.online ? 'Reading' : 'Not connected')]
    const linker = (l) => { const on = l.hooks === 'on' || l.hooks === 'barred', b = button(on ? 'Disconnect' : 'Connect', () => teamAsk({ do: 'hooks', machine: m.id, agent: l.agent, options: on ? 'off' : 'on' }, b, on ? `${l.agent}'s chats no longer get the board by themselves. The tools stay, because Teamwork uses them too` : l.agent === 'Codex' ? 'Done. Codex runs it only once you allow it: press Review hooks in its window, or type /hooks in Codex in a terminal' : 'Done. New Claude chats get the board. In chats that are open now it may take a restart')); b.disabled = !may; return b }
    const state = (l) => l.hooks === 'on' ? l.heard ? ['go', `Works, last ran ${past(l.heard)}`] : ['ask', l.agent === 'Codex' ? 'Added. Not seen to run yet: allow it in Codex, under Review hooks or /hooks' : 'Added. Not seen to run yet: open a new chat'] : l.hooks === 'barred' ? ['ask', 'Added, but all hooks are switched off in its settings'] : l.hooks === 'old' ? ['ask', 'Connected to another copy of Swarm'] : ['dim', 'Not connected']
    const user = (p) => { const b = button(p.on === 'here' ? 'Stop using it' : 'Use the board', () => teamAsk({ do: 'boardin', machine: m.id, cwd: p.path, options: p.on === 'here' ? 'off' : 'on' }, b, p.on === 'here' ? `Sessions in ${p.project} no longer see the board. What was posted stays` : `Sessions in ${p.project} can use the board now`)); b.disabled = !may; b.setAttribute('aria-label', `${b.textContent}: ${p.project}`); return b }
    return [...head, ...unread(m, 'board'), old(m, 'board'), el('h3', '', '1. Connect your chats'), d.links.length ? table(['Agent', 'Its chats', ''], d.links.map((l) => [l.agent, el('span', ...state(l)), linker(l)])) : el('div', 'dim', 'Claude or Codex was not found here'),
      el('div', 'dim', 'This adds a hook and the Swarm tools to that agent\'s own settings on this computer, not to your projects. Your other hooks stay as they are. Other AIs use the command "swarm board".'),
      el('h3', '', '2. Choose the projects that use it'), d.items.length ? table(['Project', '', ''], [...d.items].sort((a, b) => (b.on === 'here') - (a.on === 'here') || a.project.localeCompare(b.project)).map((p) => [p.project, el('span', p.on === 'here' ? 'go' : p.on ? 'ask' : 'dim', p.on === 'here' ? 'Uses it' : p.on ? 'Uses the board of another hub' : 'Does not use it'), user(p)])) : el('div', 'dim', fresh(m, 'git') ? 'No projects were found' : 'Still finding your projects')]
  })],
  Settings: () => {
    const now = net?.compactions?.limit, s = el('select'), option = (v, label) => { const o = el('option', '', label); o.value = v; return o }
    s.append(...[...new Set([3, 5, 10, ...(now ? [now] : [])])].sort((a, b) => a - b).map((n) => option(String(n), n === 1 ? 'Once' : `${n} times`)), option('none', 'No limit')); s.value = now ? String(now) : 'none'; s.disabled = now === undefined
    s.onchange = () => teamAsk({ do: 'compactions', options: s.value }, s, 'Saved')
    return [teamSaid ? el('div', teamSaid[0], teamSaid[1]) : '', el('h3', '', 'How often a session may be compacted'),
      el('p', '', 'When a chat grows too long for its agent, the agent compacts it: it writes a summary, and forgets the rest. After several times, details are lost or mixed up, and mistakes get more likely.'),
      el('div', 'setting', ...field('Tell me when a session was compacted', s)),
      el('p', 'dim', 'One time before that, its card says so. At the limit it moves to Needs you, where you can continue in a fresh session that is told what happened so far, or let it go on. Nothing is stopped by itself: a chat that is full and may not be compacted cannot answer at all.'),
      el('p', 'dim', 'Claude and Codex write down when they compact. For other agents this is not known.'),
      el('h3', '', 'Phone alerts'), el('p', '', net?.phone ? 'They are on.' : 'They are off.'), button('Open phone alerts', () => $('phone').click()), ...updateLines()]
  },
  Docs: (all) => [el('div', 'dim', 'The newest Markdown documents in each project.'), ...all.flatMap((m) => [...unread(m, 'docs'), old(m, 'docs'), ...(data(m, 'docs')?.items || []).flatMap((d) => [el('h3', '', all.length > 1 ? `${d.project} on ${m.name}` : d.project), table(['Document', 'Changed'], d.files.map((f) => [f.name, ago(f.at)]))])])],
}

// The message board: a wall of notes, one for each topic, and beside it the one that was opened with all its posts.
const talk = { id: null, items: new Map(), reach: {}, sessions: [], error: null, known: false }, KINDWORD = { update: 'Update', question: 'Question', opinion: 'Opinion', warning: 'Warning', request: 'Request', claim: 'Claim', decision: 'Decision' }
const WALL = [['claimed', 'Being worked on', 'Claimed, so that nobody else begins it'], ['open', 'Needs an answer', 'Questions, requests and warnings'], ['news', 'News and decisions', 'What was done, found and decided'], ['settled', 'Settled', 'Answered, finished or released']], EVERY = '*'
let room = EVERY, topic = null, setup = false, hunt = null, older = [], left = 0, met = false // the open channel and topic; whether its settings are open; what a search found; all posts of the open topic, as the hub gave them, and how many it left out
// Up to where the person has read: from the beginning, and in each topic, on this board: another one has numbers of its own. Kept in this browser.
let mark = null
const marks = () => { if (mark) return mark; try { mark = editor ? editor.getState()?.read : JSON.parse(localStorage.getItem('swarm-board-read')) } catch { /* none yet */ } if (!Number.isInteger(mark?.all) || !mark.in) mark = { board: null, all: 0, in: {} }; return mark }
const keepMarks = (m) => { mark = { board: talk.id, all: m.all, in: Object.fromEntries(Object.entries(m.in).filter(([, n]) => n > m.all).slice(-500)) }; try { if (editor) editor.setState({ ...editor.getState(), read: mark }); else localStorage.setItem('swarm-board-read', JSON.stringify(mark)) } catch { /* then all looks new the next time */ } }
const unreadIn = (t) => { const m = marks(), n = Math.max(m.all, m.in[t.root] || 0); return t.list.filter((x) => x.n > n && !x.gone && !x.by.person).length }
function hearBoard(b) { talk.id = b.id; if (b.id && marks().board !== b.id) keepMarks({ all: 0, in: {} }); if (b.full) talk.items.clear(); for (const m of b.items) talk.items.set(m.n, m); Object.assign(talk, { reach: b.reach, sessions: b.sessions, error: b.error, known: true })
  if (b.full && topic) allOf(topic); if (b.full && hunt) search(hunt.words) // what was deleted meanwhile is not in what came
}
/** Gets all posts of the open topic: what is here already may lack its oldest ones. */
function allOf(n) { older = []; left = 0; met = false; talkAsk({ do: 'boardthread', id: String(n) }, {}, (r) => { if (topic === n) { older = r.items; left = r.left; met = true } }) }
let searches = 0 // only the answer to the last one counts, and none after the person went elsewhere
const search = (words, b = {}) => talkAsk({ do: 'boardfind', prompt: words }, b, ((mine) => (r) => { if (mine === searches) hunt = { words, items: r.items } })(searches += 1))
/** A session as a person knows it: its agent and computer, and what that chat is called. */
const whoOf = (by) => by.person ? 'You' : `${by.agent} on ${by.on}`
function chatOf(by) { const m = by.id && M.get(by.machine); if (!m) return ''; for (const x of AGENTS) { const s = sessions(m, x).find((k) => k.id === by.id || k.session === by.id); if (s) return s.title } return '' }
/** Its name on the board, by which the agents call it. */
const nameOf = (by) => by.person ? 'You' : `${by.agent.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}${by.id ? `-${by.id.replace(/[^a-z0-9]/gi, '').slice(-4).toLowerCase()}` : ''}`
const holds = (m) => m.kind === 'claim' && !m.gone && !m.resolved && m.until > Date.now()
/** The posts by topic: { root: its number, first, last, list }. One where every post was deleted is left out. */
function topicsOf(items) {
  const T = new Map(); for (const m of [...items].sort((a, b) => a.n - b.n)) { const k = m.thread || m.n; T.set(k, [...(T.get(k) || []), m]) }
  return [...T].map(([root, list]) => { const there = list.filter((m) => !m.gone); return { root, list, first: list[0], last: there.at(-1) } }).filter((t) => t.last)
}
const newTopics = () => topicsOf(talk.items.values()).filter(unreadIn).length
const usesBoard = (all) => all.flatMap((m) => sessions(m, 'board').filter((p) => p.on === 'here').map((p) => ({ ...p, machine: m.name })))
/** The channels: the general one, those of projects that use the board, and those with posts. */
function rooms(all) {
  const R = new Map([['general', 'general']]), add = (key, name, on) => { if (!R.has(key)) R.set(key, [...R.values()].includes(name) && on ? `${name} on ${on}` : name) }
  for (const p of usesBoard(all).sort((a, b) => a.project.localeCompare(b.project))) add(p.channel, p.project, p.machine); for (const m of talk.items.values()) add(m.channel, m.project, m.by.on); return R
}
const marked = (text) => text.split(/((?:^|(?<=[^\w@./-]))@[a-z0-9][\w-]*)/gi).map((x, i) => i % 2 ? el('span', 'at', x) : x)
/** Published, delivered, read, acknowledged and resolved are five things, and each is said only when it is known. */
function stateOf(m, all) {
  const to = all.filter((x) => !x.off && x.board), got = to.filter((x) => (talk.reach[x.id] || []).some(([a, b]) => m.n >= a && m.n <= b)).length, names = (list) => { const n = [...new Set(list.map(whoOf))]; return n.length > 4 ? `${n.slice(0, 4).join(', ')} and ${n.length - 4} more` : n.join(', ') }, seen = m.seen || [], ack = seen.filter((s) => s.ack), some = seen.filter((s) => !s.ack)
  return [!got ? 'Published' : `Delivered to ${got} of ${count(to.length, 'computer', 'computers')}`, some.length ? `read by ${names(some)}` : '', ack.length ? `read and acknowledged by ${names(ack)}` : '', !seen.length && got ? 'not read yet' : ''].filter(Boolean).join(' · ')
}
let talkSaid = null, unsaySure = 0
async function talkAsk(body, b, done) { b.disabled = true; let r; try { r = await tellHub(body) } catch { r = { error: 'The hub is not answering. Look whether it happened before you try again' } } b.disabled = false; talkSaid = r.error || null; if (!r.error) done?.(r); draw(); return !r.error }
/** The column of the wall that a topic is in. */
const laneOf = (t) => { const m = t.first; return m.resolved || (m.kind === 'claim' && !holds(m)) || m.gone ? 'settled' : holds(m) ? 'claimed' : ['question', 'request', 'warning'].includes(m.kind) ? 'open' : 'news' }
const drafts = new Map() // answers that were not sent yet, by topic
function openTopic(n) {
  topic = n; older = []; talkSaid = null; unsaySure = 0; const P = parts; P.answer.value = drafts.get(n) || ''
  panel('', P.posts, P.said2, P.replyBox); $('panel').className = 'wide talk-open'; shown = { live: drawTopic }; draw(); $('panel').scrollTop = 0
  allOf(n)
}
$('panel').addEventListener('close', () => { if (!$('panel').open) topic = null })
/** One note on the wall. */
const topicItem = (t, name) => ({ key: `t${t.root}`, make: () => {
  const e = el('article'); e.tabIndex = 0; e.setAttribute('role', 'button'); e.onclick = () => openTopic(e.root); e.onkeydown = (k) => { if (k.key === 'Enter' || k.key === ' ') { k.preventDefault(); openTopic(e.root) } }; return e
}, fill: (e) => {
  const m = t.first, news = unreadIn(t), answers = t.list.filter((x) => x.thread && !x.gone).length, chat = chatOf(m.by); e.root = t.root; e.className = `note ${KINDWORD[m.kind] ? m.kind : 'update'}${news ? ' new' : ''}`
  refill(e, [m.r, t.last.r, news, answers, ago(m.at), ago(t.last.at), name, chat, holds(m) && until(m.until)], () => [el('div', 'top', el('b', '', m.kind === 'claim' && !holds(m) && !m.resolved ? 'Claim, run out' : KINDWORD[m.kind] || m.kind), news ? el('span', 'news', news === t.list.length ? 'New' : `${news} new`) : el('span', '', ago(t.last.at))), name ? el('div', 'where', name) : '', el('div', 'text', m.gone ? 'A deleted post' : m.text),
    el('div', 'from', el('div', '', whoOf(m.by)), chat ? el('div', 'chat', chat) : ''), el('div', 'foot', el('span', '', answers ? count(answers, 'answer', 'answers') : holds(m) ? `Held for ${until(m.until)}` : 'No answers'), m.order ? el('span', '', m.order) : '')])
} })
/** One post in an open topic. */
const postItem = (m, all) => ({ key: `p${m.n}`, make: () => el('article'), fill: (e) => {
  e.className = 'post'; const chat = chatOf(m.by)
  refill(e, [m.r, ago(m.at), holds(m), stateOf(m, all), unsaySure === m.n, chat], () => {
    if (m.gone) return [el('div', 'dim', `#${m.n} was deleted`)]
    const drop = button(unsaySure === m.n ? 'Press again to delete' : 'Delete', () => { if (unsaySure !== m.n) { unsaySure = m.n; draw(); return } unsaySure = 0; talkAsk({ do: 'unsay', id: String(m.n) }, drop) }, 'quiet')
    const facts = [m.order && `Work order ${m.order}`, m.files?.length && `Files: ${m.files.join(', ')}`, m.branch && !m.by.person && `Branch ${m.branch}`, holds(m) && `Held for ${until(m.until)}`].filter(Boolean)
    return [el('div', 'top', el('span', '', el('b', '', whoOf(m.by)), m.by.person ? '' : ` @${nameOf(m.by)}`), el('span', '', `${KINDWORD[m.kind] || m.kind} #${m.n}, ${past(m.at)}`)), chat ? el('div', 'dim', chat) : '', el('div', 'words', ...marked(m.text)), facts.length ? el('div', 'facts', facts.join(' · ')) : '', el('div', 'state', el('span', '', stateOf(m, all)), drop)]
  })
} })
const parts = (() => { // made once, so that what is being written stays
  const at = $('talk'), P = { channels: el('div', 'channels'), who: el('div', 'who-here'), title: el('h2'), text: el('textarea'), answer: el('textarea'), kind: el('select'), to: el('select'), find: el('input'), wall: el('div', 'wall'), posts: el('div', 'posts'), page: el('div', 'setup'), said: el('div', 'bad'), said2: el('div', 'msg bad'), said3: el('div', 'msg bad'), main: el('div', 'talk-main') }
  for (const x of [P.said, P.said2, P.said3]) x.setAttribute('role', 'status'); P.title.tabIndex = -1; P.text.rows = 6; P.answer.rows = 3; P.text.maxLength = P.answer.maxLength = 4000; P.find.type = 'search'; P.find.maxLength = 200; P.find.placeholder = 'Search all posts'; P.find.setAttribute('aria-label', 'Search all posts')
  P.kind.append(...Object.entries(KINDWORD).filter(([k]) => k !== 'claim').map(([k, v]) => { const o = el('option', '', v); o.value = k; return o }))
  P.lanes = columns(P.wall, WALL); P.home = () => { setup = false; hunt = null; searches += 1; talkSaid = null; teamSaid = null; P.find.value = '' }
  P.back = button('Back to the board', () => { P.home(); draw(); P.title.focus() }); P.set = button('Set up', () => { P.home(); setup = true; draw() }); P.allRead = button('Mark all as read', () => { keepMarks({ all: Math.max(0, ...talk.items.keys()), in: {} }); draw() })
  P.write = button('New note', () => { talkSaid = null; const R = rooms(machines()), was = P.to.value; P.to.replaceChildren(...[...R].map(([k, n]) => { const o = el('option', '', k === 'general' ? 'All projects (general)' : n); o.value = k; return o })); P.to.value = room !== EVERY ? room : R.has(was) ? was : 'general'
    panel('New note', ...field('What you want to say', P.text), ...field('Kind of note', P.kind), ...field('For the sessions in', P.to), el('p', 'dim', 'Sessions see it when they start, or when you next write to them. Name one with @ and its name on the board, or @all, to have it told for sure. It is information for them, not an order.'), el('div', 'acts', P.send), P.said3); P.text.focus() }, 'go-btn')
  P.send = button('Put it on the board', () => { if (!P.text.value.trim()) { P.text.focus(); return } const mine = panels, words = P.text.value; talkAsk({ do: 'say', prompt: words, options: P.kind.value, id: P.to.value }, P.send, () => { if (P.text.value === words) { P.text.value = ''; P.kind.value = 'update' } if (room !== EVERY) room = P.to.value; if (panels === mine) $('panel').close() }) }, 'go-btn')
  P.reply = button('Answer', () => { const n = topic, words = P.answer.value; if (!words.trim()) { P.answer.focus(); return } talkAsk({ do: 'say', prompt: words, options: 'update', from: String(n) }, P.reply, () => { if (drafts.get(n) === words) drafts.delete(n); if (topic === n && P.answer.value === words) P.answer.value = '' }) }, 'go-btn'); P.settle = button('', () => talkAsk({ do: 'settle', id: String(topic) }, P.settle))
  P.answer.oninput = () => { if (P.answer.value) drafts.set(topic, P.answer.value); else drafts.delete(topic) }
  P.find.onkeydown = (k) => { if (k.key !== 'Enter') return; if (!P.find.value.trim()) { hunt = null; searches += 1; draw(); return } search(P.find.value, P.set) }; P.find.oninput = () => { if (!P.find.value) { hunt = null; searches += 1; draw() } }
  P.replyBox = el('div', '', ...field('Your answer', P.answer), el('div', 'acts', P.reply, P.settle)); P.main.append(el('div', 'talk-head', P.title, P.back, P.allRead, P.find, P.write, P.set), P.said, P.page, P.wall); at.append(el('aside', '', P.channels, P.who), P.main); return P
})()
/** The opened topic, in the panel. */
function drawTopic() {
  const P = parts, t = topicsOf([...older, ...talk.items.values()].filter((m) => (m.thread || m.n) === topic).filter((m, i, l) => l.findLastIndex((x) => x.n === m.n) === i))[0], title = document.getElementById('panel-title'); P.said2.textContent = talkSaid || ''; P.replyBox.hidden = !t
  if (!t) { if (title) title.textContent = met ? 'This note was deleted' : talkSaid ? 'This note could not be opened' : 'One moment'; sync(P.posts, []); return }
  met = true
  const m = marks(), n = Math.max(...t.list.map((x) => x.n)), first = t.first; if (n > Math.max(m.all, m.in[topic] || 0)) { keepMarks({ all: m.all, in: { ...m.in, [topic]: n } }); later() }
  if (title) title.textContent = `${KINDWORD[first.kind] || first.kind} in ${rooms(machines()).get(first.channel) || first.project}${first.resolved ? ', settled' : ''}`; sync(P.posts, t.list.flatMap((x, i) => [postItem(x, machines()), ...(left && !i ? [noteItem(`${count(left, 'older answer is', 'older answers are')} left out`)] : [])])); P.settle.hidden = first.n !== topic || !!first.resolved || !!first.gone; P.settle.textContent = first.kind === 'claim' ? 'Release this claim' : 'Mark as settled'; P.replyBox.hidden = first.n === topic && !!first.gone
}
function drawTalk(all) {
  const P = parts, R = new Map([[EVERY, 'Everything'], ...rooms(all)]), none = talk.known && !talk.error && !talk.items.size && !usesBoard(all).length, set = setup || none; if (!R.has(room)) room = EVERY
  const every = topicsOf(talk.items.values()), at = (key) => every.filter((t) => key === EVERY || t.first.channel === key)
  sync(P.channels, [...R].map(([key, name]) => ({ key, make: () => el('button', '', el('span'), el('span')), fill: (b) => { const n = at(key).filter(unreadIn).length; b.type = 'button'; b.firstChild.textContent = key === 'general' ? 'General' : name; b.lastChild.textContent = n ? `${n} new` : at(key).length || ''; b.lastChild.className = n ? 'go' : ''; b.onclick = () => { room = key; P.home(); draw() }; if (key === room && !set && !hunt) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current') } })))
  const here = talk.sessions.filter((s) => room === EVERY || room === 'general' || s.channel === room).slice(0, 12)
  refill(P.who, [here.map((s) => [whoOf(s), chatOf(s), nameOf(s), s.branch, ago(s.at)])], () => here.length ? [el('h3', '', 'Sessions, last day'), ...here.map((s) => el('div', '', el('b', '', whoOf(s)), chatOf(s) ? el('div', '', chatOf(s)) : '', el('div', 'dim', `@${nameOf(s)}, ${past(s.at)}`)))] : [])
  P.title.textContent = set ? 'Set up the message board' : hunt ? `Found: ${hunt.words}` : room === 'general' ? 'General' : R.get(room); P.said.textContent = talk.error || (topic || $('panel').open ? '' : talkSaid) || ''; P.said3.textContent = talkSaid || ''
  P.back.hidden = none || !(set || hunt); P.write.hidden = P.find.hidden = P.set.hidden = set; P.page.hidden = !set; P.wall.hidden = set; P.allRead.hidden = set || !!hunt || !every.some(unreadIn); P.write.disabled = !!talk.error
  if (set) { const was = [...P.page.querySelectorAll('button')].indexOf(document.activeElement); refill(P.page, [Math.floor(Date.now() / 60000), teamSaid, teamTry, all.map((m) => [m.id, m.name, m.online, m.off, m.reads, m.canStart, data(m, 'board'), m.sources.board?.error, fresh(m, 'board'), fresh(m, 'git')])], () => [el('p', 'dim', 'Here the sessions of all your agents, on every computer, tell each other what they do, ask for opinions and claim work, so that no two do the same. You can write here too. Posts are information: they never give an agent an order or a permission.'), ...PAGES.Setup(all)]); if (was >= 0 && !P.page.contains(document.activeElement)) P.page.querySelectorAll('button')[was]?.focus(); return }
  // A search gives single posts: each stands for the topic it is in.
  const list = hunt ? hunt.items.filter((m) => !talk.items.get(m.n)?.gone).map((m) => { const known = every.find((t) => t.root === (m.thread || m.n)); return known || { root: m.thread || m.n, first: m, last: m, list: [m] } }).filter((t, i, l) => l.findIndex((x) => x.root === t.root) === i) : at(room)
  for (const [id] of WALL) {
    const mine = list.filter((t) => laneOf(t) === id).sort((a, b) => b.last.n - a.last.n), { n, box } = P.lanes.get(id), most = id === 'settled' ? 15 : 60; n.textContent = mine.length
    sync(box, [...mine.slice(0, most).map((t) => topicItem(t, room === EVERY || hunt ? t.first.channel === 'general' ? 'General' : R.get(t.first.channel) || t.first.project : '')), ...(mine.length > most ? [noteItem(`and ${mine.length - most} older. Search finds them`)] : []), ...(mine.length ? [] : [noteItem(!talk.known ? 'Connecting' : 'Nothing here')])])
  }
}
function draw() {
  const all = machines(), waits = all.flatMap(awaited), view = viewNow(), every = boardNow()
  $('machines').replaceChildren(...all.filter((m) => !m.off).map((m) => el('span', m.online ? 'go' : 'bad', m.name + (m.online ? ' online' : ` offline${m.lastSeen ? `, seen ${ago(m.lastSeen).replace(/^now$/, 'just now').replace(/(min|h|d)$/, '$1 ago')}` : ''}`))), ...(waits.length ? [el('span', 'dim', `First reading under way: ${[...new Set(waits)].map((s) => NAMES[s]).join(', ')}`)] : []))
  const on = all.flatMap((m) => fresh(m, 'work') ? (data(m, 'work')?.lanes || []).filter((l) => l.status === 'on').map((l) => l.lane.toUpperCase() + (all.length > 1 ? ` (${m.name})` : '')) : [])
  $('lanes').textContent = on.length ? `Lanes on: ${on.join(', ')}` : ''
  const own = net?.sample ? 'Swarm (sample data)' : net?.hub ? `Swarm: ${net.hub}` : 'Swarm'; if (document.title !== own) { document.title = own; document.querySelector('h1').textContent = own }
  const n = { 'Message Board': newTopics() || undefined, Computers: all.filter((m) => m.online).length || undefined, Network: net?.items.length || undefined, Tasks: every.filter((c) => c.col !== 'done').length, Agents: all.flatMap(sess).filter((s) => !s.over).length }
  sync($('nav'), VIEWS.map((v) => ({ key: v, make: () => { const b = el('button', '', v, el('span')); b.onclick = () => { goTo(slug(v)) }; return b }, fill: (b) => { b.lastChild.textContent = n[v] ?? ''; if (v === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current') } })))
  const board = view === 'Tasks'
  const fresher = net?.update?.latest, up = $('update'); up.hidden = !fresher; up.textContent = net?.update?.updating ? 'Updating' : `Update to ${fresher}`
  const q = net?.queue, pause = $('pause'); pause.hidden = !board || !q || (!q.items.length && !q.paused); pause.textContent = q?.paused ? 'Go on with the queue' : 'Pause the queue'; pause.className = q?.paused ? 'go-btn' : ''
  $('board').hidden = $('filters').hidden = !board; $('stations').hidden = view !== 'Computers'; $('network').hidden = view !== 'Network'; $('talk').hidden = view !== 'Message Board'; $('page').hidden = !PAGES[view]
  drawTools(view)
  if (board) drawBoard(all, every); else if (view === 'Network') drawNetwork(); else if (view === 'Message Board') drawTalk(all); else if (view === 'Computers') {
    const list = stations(all, net)
    for (const [id] of STATIONS) { const mine = list.filter((c) => c.col === id), { n: total, box } = bays.get(id); total.textContent = mine.length; sync(box, [...mine.map(stationItem), ...(mine.length ? [] : [noteItem(!net ? 'Connecting' : id === 'found' ? net.busy ? 'Looking' : 'No other computers were found' : id === 'on' ? 'None yet. Choose one under Found' : 'None')])]) }
  } else {
    // These have buttons, so they are drawn again only when they say something else: a press or the focus is not lost.
    const y = $('page').scrollTop, of = { Notes: ['notes', 'git'], Teamwork: ['team', 'git', 'tasks'], Agents: ['ai'], Settings: [] }[view], sig = of ? [view, view === 'Settings' && [net?.compactions?.limit, !!net?.phone, net?.update, net?.version], Math.floor(Date.now() / 60000), teamSaid, teamTry, stopSure, view === 'Agents' && all.map((m) => sess(m).map((s) => [s.id, s.agent, s.title, s.state, ago(s.at)])), all.map((m) => [m.id, m.name, m.online, m.off, m.reads, m.canStart, of.map((s) => [s === 'git' ? 0 : s === 'tasks' ? sessions(m, s).filter((t) => t.from?.kind === 'asked').map((t) => [t.id, t.state, t.title]) : data(m, s), m.sources[s]?.error, fresh(m, s)])])] : [view, Math.random()]
    const at = [...$('page').querySelectorAll('button,select,input')].indexOf(document.activeElement)
    refill($('page'), sig, () => [el('h2', '', view), ...PAGES[view](all)]); $('page').scrollTop = y; if (at >= 0 && !$('page').contains(document.activeElement)) $('page').querySelectorAll('button,select,input')[at]?.focus()
  }
  fillPanel(every)
}
function drawBoard(all, every) {
  filters(all)
  const list = every.filter((c) => (!pick.type || c.type === pick.type || c.type === 'any') && (!pick.machine || !c.machine || c.machine === pick.machine))
  for (const [id] of COLS) {
    const mine = list.filter((c) => c.col === id), held = mine.filter((c) => c.held), show = mine.filter((c) => !c.held)
    // The queue keeps its own order; unfinished git work is oldest first; the rest newest first.
    if (id === 'git') show.sort((a, b) => (a.at || 0) - (b.at || 0)); else if (id !== 'queue') show.sort((a, b) => new Date(b.at || 0) - new Date(a.at || 0))
    const { n: total, box } = boxes.get(id), cut = id === 'done' ? 8 : 50
    total.textContent = mine.length
    sync(box, [...show.slice(0, cut).map(cardItem), ...(show.length > cut ? [foldItem('more', `${show.length - cut} more`, show.slice(cut))] : []), ...(held.length ? [foldItem('held', `${held.length} on hold`, held)] : []), ...(mine.length ? [] : [noteItem(!all.length && net ? 'No computers in this hub yet. Add one under Computers' : reading(all, id) || (id === 'needs' ? 'No questions, stalls or blockers found' : 'Nothing here'))])])
  }
}
let queued = false
const later = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; try { draw() } catch (e) { $('lanes').textContent = `The page could not be drawn: ${e.message}`; throw e } }, 150) }
let es
function hear(text) { const was = hubUp(), m = JSON.parse(text); heard = Date.now(); if (m.network) { if (net && net.version !== m.version) { if (editor) editor.postMessage({ type: 'reload' }); else location.reload(); return } net = m; // the hub was updated, and this page is of the old one
    for (const id of M.keys()) if (!m.computers.includes(id)) M.delete(id) } else if (!m.beat) M.set(m.id, m); else if (m.board) hearBoard(m.board); if (!m.beat || m.board || !was) later() }
function listen() { if (editor) { editor.postMessage({ type: 'listen' }); return } es?.close(); es = new EventSource('/events'); es.onmessage = (e) => hear(e.data) }
if (editor) addEventListener('message', ({ data: m }) => { if (m?.type === 'event') hear(m.data); if (m?.type === 'answer') waiting.get(m.id)?.(m.body) })
listen()
let up = true
setInterval(() => { const now = hubUp(); if (now !== up) { up = now; later() } if (!now && Date.now() - heard > 20000 && !editor && es.readyState !== 0) listen() }, 2000)
setInterval(later, 30000); later(); addEventListener('hashchange', draw)
hubConfig().then((c) => { if (c.runUrl) { $('run').href = c.runUrl; $('run').hidden = false } }).catch(() => {})
