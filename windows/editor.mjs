// Packs the extension for VS Code and Cursor (a .vsix is a zip file) and has the editor install it.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { delimiter, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { VERSION, top } from '../hub/config.mjs'
import { WAS, dataDir } from '../collector/names.mjs'
import { run } from '../collector/util.mjs'

export const EDITORS = {
  vscode: { name: 'VS Code', command: 'code', app: 'Visual Studio Code', scheme: 'vscode', win: ['Microsoft VS Code', 'bin', 'code.cmd'] },
  cursor: { name: 'Cursor', command: 'cursor', app: 'Cursor', scheme: 'cursor', win: ['cursor', 'resources', 'app', 'bin', 'cursor.cmd'] },
}
const win = process.platform === 'win32'
/** The editor's own command, or null when it is not on this computer. */
export function findEditor(id) {
  const e = EDITORS[id], own = process.env[`SWARM_${id.toUpperCase()}`]
  if (own !== undefined) return own && existsSync(own) ? own : null // set by the person, or by a test
  const inApp = ['/Applications', join(homedir(), 'Applications')].map((d) => join(d, `${e.app}.app`, 'Contents', 'Resources', 'app', 'bin', e.command))
  const path = (process.env.PATH || process.env.Path || '').split(delimiter).filter(Boolean).map((d) => join(d, e.command + (win ? '.cmd' : '')))
  const local = win ? [process.env.LOCALAPPDATA && join(process.env.LOCALAPPDATA, 'Programs', ...e.win), process.env.ProgramFiles && join(process.env.ProgramFiles, ...e.win)].filter(Boolean) : []
  return [...(process.platform === 'darwin' ? inApp : []), ...path, ...local].find((p) => existsSync(p)) || null
}

const TABLE = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0 })
const crc = (b) => { let c = 0xffffffff; for (const x of b) c = TABLE[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0 }
/** A zip file of [name, content] pairs, stored as they are. */
export function zip(files) {
  const body = [], index = []; let at = 0
  for (const [name, content] of files) {
    const n = Buffer.from(name), d = Buffer.from(content), h = Buffer.alloc(26)
    h.writeUInt16LE(20, 0); h.writeUInt16LE(0x800, 2); h.writeUInt16LE(0x21, 8) // version, names are UTF-8, the date 1980-01-01
    h.writeUInt32LE(crc(d), 10); h.writeUInt32LE(d.length, 14); h.writeUInt32LE(d.length, 18); h.writeUInt16LE(n.length, 22)
    body.push(Buffer.from('PK\x03\x04'), h, n, d)
    const tail = Buffer.alloc(14); tail.writeUInt32LE(at, 10)
    index.push(Buffer.from('PK\x01\x02\x14\x00'), h, tail, n); at += 30 + n.length + d.length
  }
  const list = Buffer.concat(index), end = Buffer.alloc(18)
  end.writeUInt16LE(files.length, 4); end.writeUInt16LE(files.length, 6); end.writeUInt32LE(list.length, 8); end.writeUInt32LE(at, 12)
  return Buffer.concat([...body, list, Buffer.from('PK\x05\x06'), end])
}
export function pack(config = process.env.SWARM_CONFIG ? resolve(process.env.SWARM_CONFIG) : null) {
  const dir = join(top, 'windows', 'editor'), about = { ...JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')), version: VERSION }
  return zip([
    ['extension/package.json', JSON.stringify(about, null, 2)], ['extension/extension.js', readFileSync(join(dir, 'extension.js'))], ['extension/icon.png', readFileSync(join(top, 'windows', 'icon.png'))],
    ['extension/hub.json', JSON.stringify({ top, node: process.execPath, config, port: process.env.SWARM_PORT || null })],
    ['[Content_Types].xml', '<?xml version="1.0" encoding="utf-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="json" ContentType="application/json"/><Default Extension="js" ContentType="application/javascript"/><Default Extension="png" ContentType="image/png"/><Default Extension="vsixmanifest" ContentType="text/xml"/></Types>'],
    ['extension.vsixmanifest', `<?xml version="1.0" encoding="utf-8"?><PackageManifest Version="2.0.0" xmlns="http://schemas.microsoft.com/developer/vsx-schema/2011"><Metadata><Identity Language="en-US" Id="${about.name}" Version="${VERSION}" Publisher="${about.publisher}"/><DisplayName>${about.displayName}</DisplayName><Description xml:space="preserve">${about.description}</Description><Properties><Property Id="Microsoft.VisualStudio.Code.Engine" Value="${about.engines.vscode}"/><Property Id="Microsoft.VisualStudio.Code.ExtensionKind" Value="ui"/></Properties></Metadata><Installation><InstallationTarget Id="Microsoft.VisualStudio.Code"/></Installation><Dependencies/><Assets><Asset Type="Microsoft.VisualStudio.Code.Manifest" Path="extension/package.json" Addressable="true"/></Assets></PackageManifest>`],
  ])
}
/** A Windows .cmd file runs only through the shell: it takes off the outer quotes, and those around each word stay. */
export const shellLine = (command, args) => ['/d', '/s', '/c', `"${[command, ...args].map((a) => `"${a}"`).join(' ')}"`]
const call = (command, args, o) => win ? run('cmd.exe', shellLine(command, args), { ...o, windowsVerbatimArguments: true }) : run(command, args, o)
/** Installs the extension when it is not there, or not as it is now. Gives { fresh } or { error }. */
export async function installIn(id) {
  const command = findEditor(id), mark = join(dataDir(homedir()), `${id}.json`), file = join(tmpdir(), `swarm-${randomUUID()}.vsix`)
  if (!command) return { error: `${EDITORS[id].name} was not found on this computer` }
  const content = pack(), now = JSON.stringify({ command, crc: crc(content) })
  const has = await call(command, ['--list-extensions'], { timeout: 60000 })
  const old = `${WAS}.${WAS}` // under its old name it would be there twice
  if (!has.ok) return { error: `${EDITORS[id].name} did not say which extensions it has: ${has.err}` }
  if (has.out.split(/\s+/).includes(old)) { const r = await call(command, ['--uninstall-extension', old], { timeout: 60000 }); if (!r.ok) return { error: `${EDITORS[id].name} did not take out the extension under its old name, Agent Hub: ${r.err}. Uninstall it on the Extensions page, then try again` } }
  try { if (/^swarm-for-agents\.swarm-for-agents\s*$/m.test(has.out) && readFileSync(mark, 'utf8') === now) return { fresh: false } } catch { /* first time */ }
  try {
    writeFileSync(file, content, { mode: 0o600 })
    const r = await call(command, ['--install-extension', file, '--force'], { timeout: 120000 })
    if (!r.ok) return { error: `${EDITORS[id].name} did not take the extension: ${r.err}` }
    mkdirSync(dataDir(homedir()), { recursive: true, mode: 0o700 }); writeFileSync(mark, now, { mode: 0o600 })
    return { fresh: true }
  } finally { rmSync(file, { force: true }) }
}
/** Opens a new Claude chat with `prompt` filled in, not sent, in the VS Code window of a folder. False when that cannot be done. */
export async function newClaudeChat(cwd, prompt) {
  const command = findEditor('vscode'); if (!command) return false
  const has = await call(command, ['--list-extensions'], { timeout: 20000 }); if (!has.ok || !/^anthropic\.claude-code\s*$/m.test(has.out)) return false
  if (!(await call(command, [cwd], { timeout: 20000 })).ok) return false; await new Promise((r) => setTimeout(r, 1500)) // that window comes to the front, and a link opens in the front one
  return (await call(command, ['--open-url', `vscode://anthropic.claude-code/open?prompt=${encodeURIComponent(prompt)}`], { timeout: 20000 })).ok
}
export const openIn = (id, hub = '') => call(findEditor(id), ['--open-url', `${EDITORS[id].scheme}://swarm-for-agents.swarm-for-agents/open${hub ? `/${hub}` : ''}`], { timeout: 30000 })
