// Agent Hub inside VS Code and Cursor: the hub's own page in an editor tab. The page cannot reach the hub from here by
// itself, so this passes its messages on. hub.json, written when this is packed (windows/editor.mjs), says where the hub is.
const vscode = require('vscode'), http = require('node:http'), fs = require('node:fs'), path = require('node:path')
const { execFile } = require('node:child_process'), { randomBytes } = require('node:crypto')

let panel = null, stream = null, url = null, starting = null
const place = () => JSON.parse(fs.readFileSync(path.join(__dirname, 'hub.json'), 'utf8')) // { top, node, config, port }

/** Starts the hub if it is not running, and gives its address. */
function start() {
  const { top, node, config, port } = place()
  const command = [node, '/usr/local/bin/node', '/opt/homebrew/bin/node'].find((p) => fs.existsSync(p)) || 'node'
  const env = { ...process.env, ...(config ? { AGENT_HUB_CONFIG: config } : {}), ...(port ? { AGENT_HUB_PORT: port } : {}) }
  for (const k of Object.keys(env)) if (/^(ELECTRON_|VSCODE_)/.test(k)) delete env[k]
  starting ||= new Promise((ok, no) => execFile(command, [path.join(top, 'bin', 'agent-hub.mjs'), '--no-open'], { env, timeout: 30000, windowsHide: true }, (e, out, err) => {
    const m = /http:\/\/localhost:(\d+)/.exec(out)
    if (m) ok(`http://127.0.0.1:${m[1]}`); else no(new Error(String(err || e?.message || 'no answer').trim().slice(0, 400)))
  })).finally(() => { starting = null })
  return starting
}
/** Passes the hub's live messages to the page, and connects again when they stop. */
function listen(to) {
  stream?.destroy()
  if (!url || panel !== to) return
  let done = false
  const again = () => { if (done) return; done = true; setTimeout(() => { if (panel === to && stream === req) listen(to) }, 2000) }
  const req = http.get(`${url}/events`, (res) => {
    if (res.statusCode !== 200) { res.resume(); again(); return }
    let text = ''
    res.setEncoding('utf8').on('data', (d) => {
      text += d
      const parts = text.split('\n\n'); text = parts.pop()
      for (const p of parts) if (p.startsWith('data: ') && panel === to) to.webview.postMessage({ type: 'event', data: p.slice(6) })
    }).on('close', again).on('error', again)
  })
  req.setTimeout(15000, () => req.destroy()).on('error', again); stream = req
}
/** One request to the hub: { status, body }. Only these two; the page cannot reach anything else through this. */
function ask(what, body) {
  const post = what === 'do'
  return new Promise((ok, no) => {
    const req = http.request(`${url}${post ? '/api/do' : '/config'}`, { method: post ? 'POST' : 'GET', headers: post ? { 'content-type': 'application/json', origin: url } : {} }, (res) => {
      const parts = []; res.on('data', (d) => parts.push(d)).on('error', no).on('end', () => { try { ok(JSON.parse(Buffer.concat(parts).toString('utf8'))) } catch (e) { no(e) } })
    })
    req.setTimeout(20000, () => req.destroy(new Error('no answer'))).on('error', no).end(post ? JSON.stringify(body) : undefined)
  })
}
const escape = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')
function html(webview) {
  const hub = path.join(place().top, 'hub'), at = (f) => escape(webview.asWebviewUri(vscode.Uri.file(path.join(hub, f)))), nonce = randomBytes(16).toString('base64')
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' ${webview.cspSource}; style-src ${webview.cspSource} 'nonce-${nonce}'; base-uri 'none'; form-action 'none'`
  return fs.readFileSync(path.join(hub, 'index.html'), 'utf8')
    .replace('<meta charset="utf-8">', `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${escape(csp)}">`)
    .replace(/<link rel="stylesheet"[^>]*>/, `<link rel="stylesheet" href="${at('style.css')}"><link rel="stylesheet" href="${at('editor.css')}">`)
    .replace(/<script type="module"[^>]*><\/script>/, `<script nonce="${nonce}">{ const editor = acquireVsCodeApi(); globalThis.agentHubEditor = editor }</script><script type="module" nonce="${nonce}" src="${at('app.mjs')}"></script>`)
}
function message(to, text) { to.webview.html = `<body><p>${escape(text)}</p></body>` }
async function show(to) {
  panel = to
  to.webview.options = { enableScripts: true, localResourceRoots: [vscode.Uri.file(path.join(place().top, 'hub'))] }
  to.onDidDispose(() => { if (panel === to) { panel = null; stream?.destroy(); stream = null } })
  to.webview.onDidReceiveMessage(async (m) => {
    if (m?.type === 'listen') { listen(to); return }
    if (m?.type !== 'do' && m?.type !== 'config') return
    let body; try { body = await ask(m.type, m.body) } catch { body = null }
    if (panel === to) to.webview.postMessage({ type: 'answer', id: m.id, body })
  })
  message(to, 'Starting Agent Hub')
  try { url = await start(); if (panel === to) to.webview.html = html(to.webview) } catch (e) { if (panel === to) message(to, `Agent Hub could not be started: ${e.message}`) }
}
async function open() {
  if (panel) { panel.reveal(); return }
  try {
    const p = vscode.window.createWebviewPanel('agentHub', 'Agent Hub', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true })
    p.iconPath = vscode.Uri.file(path.join(__dirname, 'icon.png')); await show(p)
  } catch (e) { vscode.window.showErrorMessage(`Agent Hub: ${e.message}`) }
}
exports.activate = (context) => {
  const item = vscode.window.createStatusBarItem('agentHub', vscode.StatusBarAlignment.Left, 0)
  Object.assign(item, { name: 'Agent Hub', text: '$(project) Agent Hub', tooltip: 'See and run your agents', command: 'agentHub.open' }); item.show()
  context.subscriptions.push(item, vscode.commands.registerCommand('agentHub.open', open),
    vscode.window.registerUriHandler({ handleUri: () => open() }), // agent-hub vscode, agent-hub cursor
    vscode.window.registerWebviewPanelSerializer('agentHub', { deserializeWebviewPanel: async (p) => { if (panel) { p.dispose(); return } await show(p) } }),
    { dispose: () => stream?.destroy() })
}
exports.deactivate = () => stream?.destroy()
