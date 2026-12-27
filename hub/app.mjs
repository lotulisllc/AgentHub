import { AGENTS, ago, awaited, cards, count, data, folder, fresh, places, reading, same, sessions, writersIn, NAMES } from './cards.mjs'

// How this page reaches the hub: by itself in a browser or a window of its own, through the extension in VS Code and Cursor.
const editor = globalThis.agentHubEditor, waiting = new Map()
let here = editor?.getState()?.view || '', asked = 0
const viaEditor = (type, body) => new Promise((resolve, reject) => {
  const id = asked += 1, done = (f, v) => { clearTimeout(timer); waiting.delete(id); f(v) }, timer = setTimeout(() => done(reject, new Error('no answer')), 25000)
  waiting.set(id, (v) => v ? done(resolve, v) : done(reject, new Error('no answer'))); editor.postMessage({ type, id, body })
})
const tellHub = async (body) => editor ? viaEditor('do', body) : (await fetch('/api/do', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })).json()
const hubConfig = async () => editor ? viaEditor('config') : (await fetch('/config')).json()
const section = () => editor ? here : location.hash.slice(1)
function goTo(view) { if (editor) { here = view; editor.setState({ view }); draw() } else location.hash = view }
const newId = () => crypto.randomUUID?.() || [...crypto.getRandomValues(new Uint8Array(16))].map((b, i) => (i === 6 ? b & 15 | 64 : i === 8 ? b & 63 | 128 : b).toString(16).padStart(2, '0')).join('').replace(/^(.{8})(.{4})(.{4})(.{4})/, '$1-$2-$3-$4-')

const M = new Map(), $ = (id) => document.getElementById(id)
const COLS = [['needs', 'Needs you'], ['queue', 'Queued'], ['work', 'Working'], ['idle', 'Idle sessions'], ['git', 'To commit or merge', 'Compared with the last fetch on that computer'], ['done', 'Done, last day']]
const TYPES = { session: 'Sessions', order: 'Orders', git: 'Branches' }, VIEWS = ['Tasks', 'Agents', 'Insights', 'Code base', 'Apps', 'Docs']
const TONE = { 'needs you': 'ask', 'no answer': 'ask', incomplete: 'ask', working: 'go', building: 'go', blocked: 'bad', stalled: 'bad', failed: 'bad', offline: 'bad', error: 'bad', quiet: 'ask', 'same folder': 'ask', looping: 'bad', 'out of usage': 'bad' }
const pick = { machine: null, type: null }
const slug = (v) => v.toLowerCase().replace(/ /g, '-'), viewNow = () => VIEWS.find((v) => slug(v) === section()) || 'Tasks'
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
const boxes = new Map(COLS.map(([id, name, hint]) => {
  const n = el('span'), box = el('div', 'cards'), h = el('h2', '', name, n); h.tabIndex = -1
  const col = el('section', 'col', h, hint ? el('div', 'hint', hint) : null, box); col.setAttribute('aria-label', name); $('board').append(col)
  return [id, { n, box }]
}))
function filters(all) {
  const b = (key, label, on, f) => ({ key, make: () => el('button'), fill: (e) => { e.textContent = label; e.setAttribute('aria-pressed', on); e.onclick = () => { f(); draw() } } })
  sync($('filters'), [b('all', 'All', !pick.type && !pick.machine, () => { pick.type = pick.machine = null }), ...Object.entries(TYPES).map(([k, n]) => b(k, n, pick.type === k, () => { pick.type = pick.type === k ? null : k })),
    ...(all.length > 1 ? all.map((m) => b(`m${m.id}`, m.name, pick.machine === m.name, () => { pick.machine = pick.machine === m.name ? null : m.name })) : [])])
}

let heard = Date.now()
const hubUp = () => Date.now() - heard < 15000
/** The computers as they stand now: with no word from the hub, none of them is live. */
const machines = () => hubUp() ? [...M.values()] : [...M.values()].map((m) => ({ ...m, online: false, error: 'The hub is not answering' }))

// The panel: a card's details, or a new task.
let shown = null // the open card's key
async function act(body, say, busy) {
  busy.disabled = true; say.className = 'msg dim'; say.textContent = 'Sending'
  let r
  try { r = await tellHub(body) } catch { r = { error: 'The hub is not answering. Look whether it happened before you try again' } }
  busy.disabled = false; say.className = `msg ${r.error ? 'bad' : 'go'}`; say.textContent = r.error || ''
  return !r.error
}
let panels = 0 // which panel is open: an answer that comes late must not touch the next one
function panel(title, ...k) {
  panels += 1; shown = null
  const h = el('h2', '', title); h.id = 'panel-title'
  $('panel').replaceChildren(button('Close', () => $('panel').close()), h, ...k.filter(Boolean)); if (!$('panel').open) $('panel').showModal()
}
$('panel').addEventListener('close', () => { if ($('panel').open) return; shown = null; // open again: this news is about the card before
  if (document.activeElement === document.body) (viewNow() === 'Tasks' ? $('board').querySelector('h2') : $('nav').querySelector('[aria-current]'))?.focus() })
const field = (label, input) => { input.id = `f-${label.replace(/\W/g, '')}`; const l = el('label', '', label); l.htmlFor = input.id; return [l, input] }
function openCard(c) {
  const detail = el('div'), acts = el('div'), say = el('div', 'msg'); say.setAttribute('role', 'status')
  if (c.task) {
    const t = el('textarea'); t.rows = 4; t.maxLength = 50000
    const send = button('Send', async () => { if (await act({ do: 'reply', machine: c.task.machine, id: c.task.id, prompt: t.value }, say, send)) t.value = '' }, 'go-btn')
    const stop = button('Stop', async () => { if (await act({ do: 'stop', machine: c.task.machine, id: c.task.id }, say, stop)) say.textContent = 'Stopping' })
    acts.append(el('div', 'when-idle', ...field('Reply', t), el('div', 'acts', send)), el('div', 'acts when-working', stop), say)
  }
  panel(c.title, detail, acts); shown = { key: c.key, detail, acts, card: c }; fillPanel(cards(machines()))
}
const HELP = { clash: 'Let one finish or stop it first, or give one of them its own copy of the project (git worktree).', git: 'To commit or push this, open that folder in VS Code, or start a task there.', order: 'Orders are changed in the studio, not here.', session: 'Answer this session in the window it runs in.' }
function fillPanel(list) {
  if (!shown) return
  const now = list.find((x) => x.key === shown.key), c = now || shown.card, t = c.task
  if (now) shown.card = now
  refill(shown.detail, [c.state, c.off, c.machine, c.subs, t, !now], () => [
    el('div', TONE[c.state] || 'dim', c.state + (c.machine ? ` on ${c.machine}` : '') + (c.off ? ', last known, not live' : '')), now ? null : el('p', 'ask', 'This is no longer on the board.'),
    ...(t ? [el('p', '', `${t.agent} in ${t.cwd}`), el('p', 'dim', t.mode === 'edit' ? 'May change files in that folder' : 'May only read'), t.error ? el('p', 'bad', t.error) : null, t.refused.length ? el('p', 'ask', `Was not allowed to use: ${t.refused.join(', ')}`) : null,
      ...t.turns.flatMap((x, i) => [el('div', 'turn', el('div', 'who', 'You'), el('pre', '', x.prompt)), x.answer || i === t.turns.length - 1 ? el('div', 'turn', el('div', 'who', t.agent), el('pre', '', x.answer || (t.state === 'working' ? 'Working' : 'No answer'))) : null]), t.now ? el('p', 'go', `Now: ${t.now}`) : null]
      : [...c.subs.map((x) => el('p', '', x)), el('p', 'dim', c.state === 'same folder' ? HELP.clash : HELP[c.type] || '')])])
  if (t) { const w = t.state === 'working'; shown.acts.querySelector('.when-idle').hidden = w; shown.acts.querySelector('.when-working').hidden = !w && t.state !== 'stalled' }
}
$('new').onclick = () => {
  const able = machines().filter((m) => m.online && m.canStart?.length)
  if (!able.length) {
    panel('New task', el('p', '', 'No connected computer lets the hub start tasks yet.'), el('p', '', 'On each computer where it may, set "allowStart": true in collector.json in the Agent Hub folder, then restart the hub.')); return
  }
  const what = el('textarea'); what.rows = 6; what.maxLength = 50000
  const where = el('select', '', el('option', '', 'Choose a folder')); where.options[0].value = ''
  for (const m of able) for (const g of places(m)) {
    const group = el('optgroup'); group.label = able.length > 1 ? `${g.name} on ${m.name}` : g.name
    for (const p of g.folders) { const o = el('option', '', p.label); o.value = JSON.stringify([m.id, p.path]); group.append(o) }
    where.append(group)
  }
  const who = el('select'), note = el('p', 'dim'), warn = el('p', 'ask'), say = el('div', 'msg'); say.setAttribute('role', 'status')
  const target = () => { const [id, cwd] = where.value ? JSON.parse(where.value) : []; return { m: M.get(id), cwd } }
  const agentsFor = () => { const list = target().m?.canStart || [...new Set(able.flatMap((m) => m.canStart))], old = who.value; who.replaceChildren(...list.map((a) => el('option', '', a))); if (list.includes(old)) who.value = old }
  const radio = (v, label, on) => { const r = el('input'); r.type = 'radio'; r.name = 'mode'; r.value = v; r.checked = on; return el('label', '', r, ` ${label}`) }
  const modes = el('fieldset', '', el('legend', '', 'What it may do'), radio('read', 'Only read', true), radio('edit', 'Change files in that folder', false))
  const mode = () => modes.querySelector('input:checked').value
  warn.setAttribute('role', 'status')
  /** Who else works in the chosen folder, when this task would change files too. */
  const others = () => { const { m, cwd } = target(); return m && mode() === 'edit' ? writersIn(m, cwd) : [] }
  let seen = '' // the others the person has been told about
  function clash() {
    const list = others(), text = list.length ? `${list.map((s) => `${s.agent} (${s.title})`).join(' and ')} ${list.length === 1 ? 'is' : 'are'} already working in this project copy and may change files there. Two at once can undo each other's work.` : ''
    if (warn.textContent !== text) warn.textContent = text
    start.textContent = text ? 'Start anyway' : 'Start'
    return list.map((s) => s.id).join()
  }
  function explain() {
    note.textContent = mode() === 'read' ? 'It can look at files and answer. It cannot change any.'
      : who.value === 'Mistral' ? 'It can change files in that folder. Commands and anything outside it are refused, unless your Vibe settings already allow them.' : who.value === 'Codex' ? 'It can change files and run commands in that folder, and write in the system\'s temporary folders. It has no network access and cannot ask you first.' : 'It can change files without asking. Anything else it would ask about is refused, unless your Claude settings already allow it.'
  }
  let id = newId() // the same id until it has started: pressing twice cannot start two
  const start = button('Start', async () => {
    const { m, cwd } = target()
    if (!what.value.trim() || !m) { say.className = 'msg bad'; say.textContent = what.value.trim() ? 'Choose a folder' : 'Write what should be done'; (m ? what : what.value.trim() ? where : what).focus(); return }
    const now = clash(); if (now && now !== seen) { seen = now; say.className = 'msg ask'; say.textContent = 'Someone else has begun to work there. Press again to start anyway'; return }
    const mine = panels
    if (await act({ do: 'start', machine: m.id, id, agent: who.value, cwd, mode: mode(), prompt: what.value, anyway: now ? 'yes' : undefined }, say, start)) { id = newId(); if (panels !== mine || !$('panel').open) return; goTo('tasks'); pick.type = pick.machine = null; $('panel').close(); draw() }
  }, 'go-btn')
  const changed = () => { explain(); seen = clash() }
  where.onchange = () => { agentsFor(); changed() }; who.onchange = explain; for (const r of modes.querySelectorAll('input')) r.onchange = changed
  agentsFor(); changed()
  panel('New task', ...field('What should be done', what), ...field('Folder', where), ...field('Agent', who), modes, note, warn, el('div', 'acts', start), say); what.focus()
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
const PAGES = {
  Agents: (all) => all.flatMap((m) => {
    const list = sess(m), open = list.filter((s) => !s.over).sort((a, b) => b.at - a.at)
    return [el('h3', '', m.name), old(m, ...AGENTS), table(['Agent', 'Working', 'Open', 'The hub may start it'], m.agents.map((a) => [a, list.filter((s) => s.agent === a && s.state === 'working').length, open.filter((s) => s.agent === a).length, m.canStart?.includes(a) ? 'Yes' : 'No']), [1, 2]),
      el('h3', '', `Open sessions on ${m.name}`), open.length ? table(['Session', 'Agent', 'State', 'Last active'], open.map((s) => [s.title, s.agent, toned(s.state), ago(s.at)])) : el('div', 'dim', 'None')]
  }),
  Insights: (all) => {
    const c = cards(all), by = {}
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
  Docs: (all) => [el('div', 'dim', 'The newest Markdown documents in each project.'), ...all.flatMap((m) => [...unread(m, 'docs'), old(m, 'docs'), ...(data(m, 'docs')?.items || []).flatMap((d) => [el('h3', '', all.length > 1 ? `${d.project} on ${m.name}` : d.project), table(['Document', 'Changed'], d.files.map((f) => [f.name, ago(f.at)]))])])],
}
function draw() {
  const all = machines(), waits = all.flatMap(awaited), view = viewNow(), every = cards(all)
  $('machines').replaceChildren(...all.map((m) => el('span', m.online ? 'go' : 'bad', m.name + (m.online ? ' online' : ` offline${m.lastSeen ? `, seen ${ago(m.lastSeen).replace(/^now$/, 'just now').replace(/(min|h|d)$/, '$1 ago')}` : ''}`))), ...(waits.length ? [el('span', 'dim', `First reading under way: ${[...new Set(waits)].map((s) => NAMES[s]).join(', ')}`)] : []))
  const on = all.flatMap((m) => fresh(m, 'work') ? (data(m, 'work')?.lanes || []).filter((l) => l.status === 'on').map((l) => l.lane.toUpperCase() + (all.length > 1 ? ` (${m.name})` : '')) : [])
  $('lanes').textContent = on.length ? `Lanes on: ${on.join(', ')}` : ''
  const n = { Tasks: every.filter((c) => c.col !== 'done').length, Agents: all.flatMap(sess).filter((s) => !s.over).length }
  sync($('nav'), VIEWS.map((v) => ({ key: v, make: () => { const b = el('button', '', v, el('span')); b.onclick = () => { goTo(slug(v)) }; return b }, fill: (b) => { b.lastChild.textContent = n[v] ?? ''; if (v === view) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current') } })))
  const board = view === 'Tasks'
  $('board').hidden = $('filters').hidden = !board; $('page').hidden = board
  if (board) drawBoard(all, every); else { const y = $('page').scrollTop; $('page').replaceChildren(el('h2', '', view), ...PAGES[view](all).filter((x) => x != null && x !== '')); $('page').scrollTop = y }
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
    sync(box, [...show.slice(0, cut).map(cardItem), ...(show.length > cut ? [foldItem('more', `${show.length - cut} more`, show.slice(cut))] : []), ...(held.length ? [foldItem('held', `${held.length} on hold`, held)] : []), ...(mine.length ? [] : [noteItem(reading(all, id) || (id === 'needs' ? 'No questions, stalls or blockers found' : 'Nothing here'))])])
  }
}
let queued = false
const later = () => { if (queued) return; queued = true; setTimeout(() => { queued = false; try { draw() } catch (e) { $('lanes').textContent = `The page could not be drawn: ${e.message}`; throw e } }, 150) }
let es
function hear(text) { const was = hubUp(), m = JSON.parse(text); heard = Date.now(); if (!m.beat) M.set(m.id, m); if (!m.beat || !was) later() }
function listen() { if (editor) { editor.postMessage({ type: 'listen' }); return } es?.close(); es = new EventSource('/events'); es.onmessage = (e) => hear(e.data) }
if (editor) addEventListener('message', ({ data: m }) => { if (m?.type === 'event') hear(m.data); if (m?.type === 'answer') waiting.get(m.id)?.(m.body) })
listen()
let up = true
setInterval(() => { const now = hubUp(); if (now !== up) { up = now; later() } if (!now && Date.now() - heard > 20000 && !editor && es.readyState !== 0) listen() }, 2000)
setInterval(later, 30000); later(); addEventListener('hashchange', draw)
hubConfig().then((c) => { if (c.runUrl) { $('run').href = c.runUrl; $('run').hidden = false } }).catch(() => {})
