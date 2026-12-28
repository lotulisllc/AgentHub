// Swarm inside VS Code and Cursor: the hub's own page in an editor tab. The page cannot reach the hub from here by
// itself, so this passes its messages on. hub.json, written when this is packed (windows/editor.mjs), says where the hub is.
const vscode = require('vscode'), http = require('node:http'), fs = require('node:fs'), path = require('node:path')
const { execFile } = require('node:child_process'), { randomBytes } = require('node:crypto')

const isName = (s) => typeof s === 'string' && /^[a-z0-9][a-z0-9-]{0,30}$/.test(s)
const hubs = new Map() // a hub's name, '' for the main one -> { name, panel, stream, url, starting }
const hubOf = (name) => { if (!hubs.has(name)) hubs.set(name, { name, panel: null, stream: null, url: null, starting: null }); return hubs.get(name) }
const place = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'hub.json'), 'utf8')) // { top, node, config, port }

/** Starts this hub if it is not running, and gives its address. */
function start(h) {
  const { top, node, config, port } = place()
  const command = [node, '/usr/local/bin/node', '/opt/homebrew/bin/node'].find((p) => fs.existsSync(p)) || 'node'
  const env = { ...process.env }
  for (const k of Object.keys(env)) if (/^(ELECTRON_|VSCODE_|(SWARM|AGENT_HUB)_(NAME|CONFIG|PORT)$)/.test(k)) delete env[k] // which hub is meant is said here
  if (!h.name && config) env.SWARM_CONFIG = config
  if (!h.name && port) env.SWARM_PORT = port
  h.starting ||= new Promise((ok, no) => execFile(command, [path.join(top, 'bin', 'swarm.mjs'), ...(h.name ? ['--hub', h.name] : []), '--no-open'], { env, timeout: 30000, windowsHide: true }, (e, out, err) => {
    const m = /http:\/\/localhost:(\d+)/.exec(out)
    if (m) ok(`http://127.0.0.1:${m[1]}`); else no(new Error(String(err || e?.message || 'no answer').trim().slice(0, 400)))
  })).finally(() => { h.starting = null })
  return h.starting
}
/** Passes the hub's live messages to the page, and connects again when they stop. */
function listen(h, to) {
  h.stream?.destroy()
  if (!h.url || h.panel !== to) return
  let done = false
  const again = () => { if (done) return; done = true; setTimeout(() => { if (h.panel === to && h.stream === req) listen(h, to) }, 2000) }
  const req = http.get(`${h.url}/events`, (res) => {
    if (res.statusCode !== 200) { res.resume(); again(); return }
    let text = ''
    res.setEncoding('utf8').on('data', (d) => {
      text += d
      const parts = text.split('\n\n'); text = parts.pop()
      for (const p of parts) if (p.startsWith('data: ') && h.panel === to) to.webview.postMessage({ type: 'event', data: p.slice(6) })
    }).on('close', again).on('error', again)
  })
  req.setTimeout(15000, () => req.destroy()).on('error', again); h.stream = req
}
/** One request to the hub: { status, body }. Only these two; the page cannot reach anything else through this. */
function ask(url, what, body) {
  const post = what === 'do'
  return new Promise((ok, no) => {
    const req = http.request(`${url}${post ? '/api/do' : '/config'}`, { method: post ? 'POST' : 'GET', headers: post ? { 'content-type': 'application/json', origin: url } : {} }, (res) => {
      const parts = []; res.on('data', (d) => parts.push(d)).on('error', no).on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8'))) } catch (e) { no(e) } })
    })
    req.setTimeout(65000, () => req.destroy(new Error('no answer'))).on('error', no).end(post ? JSON.stringify(body) : undefined)
  })
}
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
function html(webview, name) {
  const hub = path.join(place().top, 'hub'), at = (f) => escape(webview.asWebviewUri(vscode.Uri.file(path.join(hub, f)))), nonce = randomBytes(16).toString('base64')
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src ${webview.cspSource} 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`
  return fs.readFileSync(path.join(hub, 'index.html'), 'utf8')
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escape(csp)}">`)
    .replace(/<link rel="stylesheet"[^>]*>/, `<link rel="stylesheet" href="${at('style.css')}"><link rel="stylesheet" href="${at('editor.css')}">`)
    .replace(/<script type="module"[^>]*><\/script>/, `<script nonce="${nonce}">{ const editor = acquireVsCodeApi(); editor.setState({ ...editor.getState(), hub: '${name}' }); globalThis.swarmEditor = editor }</script><script type="module" nonce="${nonce}" src="${at('app.mjs')}"></script>`)
}
function message(to, text) { to.webview.html = `<body><p>${escape(text)}</p></body>` }
async function show(h, to) {
  h.panel = to
  to.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(path.join(place().top, 'hub'))] }
  to.onDidDispose(() => { if (h.panel === to) { h.panel = null; h.stream?.destroy(); h.stream = null } })
  to.webview.onDidReceiveMessage(async (m) => {
    if (m?.type === 'listen') { listen(h, to); return }
    if (m?.type === 'reload') { to.webview.html = html(to.webview, h.name); return } // the hub was updated, and its page with it
    if (m?.type !== 'do' && m?.type !== 'config') return
    let body; try { body = await ask(h.url, m.type, m.body) } catch { body = null }
    if (h.panel === to) to.webview.postMessage({ type: 'answer', id: m.id, body })
  })
  message(to, 'Starting Swarm')
  try { h.url = await start(h); if (h.panel === to) to.webview.html = html(to.webview, h.name) } catch (e) { if (h.panel === to) message(to, `Swarm could not be started: ${e.message}`) }
}
async function open(name = '') {
  const h = hubOf(name)
  if (h.panel) { h.panel.reveal(); return }
  try {
    const p = vscode.window.createWebviewPanel('swarm', name ? `Swarm: ${name}` : 'Swarm', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true })
    p.iconPath = vscode.Uri.file(path.join(__dirname, 'icon.png')); await show(h, p)
  } catch (e) { vscode.window.showErrorMessage(`Swarm: ${e.message}`) }
}
const stop = () => { for (const h of hubs.values()) h.stream?.destroy() }
exports.activate = (context) => {
  const item = vscode.window.createStatusBarItem('swarm', vscode.StatusBarAlignment.Left, 0)
  Object.assign(item, { name: 'Swarm', text: '$(project) Swarm', tooltip: 'See and run your agents', command: 'swarm.open' }); item.show()
  context.subscriptions.push(item, vscode.commands.registerCommand('swarm.open', () => open()),
    vscode.window.registerUriHandler({ handleUri: (uri) => { const name = /^\/open\/(.+)$/.exec(uri?.path || '')?.[1]; return open(isName(name) ? name : '') } }), // swarm vscode, swarm --hub work cursor
    vscode.window.registerWebviewPanelSerializer('swarm', { deserializeWebviewPanel: async (p, state) => { const h = hubOf(isName(state?.hub) ? state.hub : ''); if (h.panel) { p.dispose(); return } await show(h, p) } }),
    { dispose: stop })
}
exports.deactivate = stop
