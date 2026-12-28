// Swarm in a window of its own. On a Mac: a small app, built here with Apple's own tools, in ~/Applications.
// Elsewhere: a window of the browser that has no tabs or address bar.
import { createHash, randomUUID } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import { VERSION, hubName, top } from '../hub/config.mjs'
import { WAS } from '../collector/names.mjs'
import { run } from '../collector/util.mjs'

const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;')
const folder = () => process.env.SWARM_APPS || join(homedir(), 'Applications')
/** Builds the app when it is not there, or not as it is now. Gives { path, fresh } or { error }. */
export async function buildMac() {
  const hub = hubName(), ID = `local.swarm.app${hub ? `.${hub}` : ''}`, named = `Swarm${hub ? ` ${hub}` : ''}`
  const src = join(top, 'windows', 'mac', 'main.swift'), icon = join(top, 'windows', 'icon.png'), app = join(folder(), `${named}.app`)
  const keys = { HubTop: top, HubNode: process.execPath, HubPath: process.env.PATH || '', HubConfig: process.env.SWARM_CONFIG ? resolve(process.env.SWARM_CONFIG) : '', HubPort: process.env.SWARM_PORT || '', HubName: hub }
  const mark = createHash('sha256').update(readFileSync(src)).update(readFileSync(icon)).update(readFileSync(new URL(import.meta.url))).update(JSON.stringify([VERSION, keys.HubTop, keys.HubNode, keys.HubConfig, keys.HubPort, hub, process.arch])).digest('hex')
  const plist = join(app, 'Contents', 'Info.plist')
  if (existsSync(app)) {
    let was = ''; try { was = readFileSync(plist, 'utf8') } catch { /* not ours, or broken */ }
    if (was.includes(mark)) return { path: app, fresh: false }
    if (!was.includes(`<string>${ID}</string>`)) return { error: `There is already something else called "${named}" in ${folder()}. Move it away first` }
  }
  if (!(await run('xcode-select', ['-p'], { timeout: 10000 })).ok) return { error: 'Building the window needs Apple\'s command line tools. Run: xcode-select --install\nThen try again, or use another way: swarm chrome' }
  const work = join(folder(), `.swarm-${randomUUID()}`), to = join(work, 'Swarm.app', 'Contents')
  try {
    for (const d of ['MacOS', 'Resources']) mkdirSync(join(to, d), { recursive: true })
    const steps = [['swiftc', ['-O', '-o', join(to, 'MacOS', 'Swarm'), src], 180000]]
    const set = join(work, 'icon.iconset'); mkdirSync(set)
    for (const n of [16, 32, 128, 256, 512]) for (const k of [1, 2]) steps.push(['sips', ['-z', String(n * k), String(n * k), icon, '--out', join(set, `icon_${n}x${n}${k === 2 ? '@2x' : ''}.png`)], 30000])
    steps.push(['iconutil', ['-c', 'icns', '-o', join(to, 'Resources', 'icon.icns'), set], 30000])
    for (const [cmd, args, timeout] of steps) { const r = await run(cmd, args, { timeout }); if (!r.ok) return { error: `The window could not be built (${cmd}): ${r.err}` } }
    writeFileSync(join(to, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>CFBundleIdentifier</key><string>${ID}</string><key>CFBundleName</key><string>${named}</string><key>CFBundleExecutable</key><string>Swarm</string><key>CFBundleIconFile</key><string>icon</string>
<key>CFBundlePackageType</key><string>APPL</string><key>CFBundleShortVersionString</key><string>${VERSION}</string><key>CFBundleVersion</key><string>${VERSION}</string><key>LSMinimumSystemVersion</key><string>12.0</string><key>NSHighResolutionCapable</key><true/>
<key>NSAppTransportSecurity</key><dict><key>NSAllowsLocalNetworking</key><true/></dict>
${['Documents', 'Desktop', 'Downloads'].map((d) => `<key>NS${d}FolderUsageDescription</key><string>The hub looks there for your projects and their git work.</string>`).join('')}
${Object.entries(keys).map(([k, v]) => `<key>${k}</key><string>${x(v)}</string>`).join('')}<key>HubMark</key><string>${mark}</string></dict></plist>
`)
    const signed = await run('codesign', ['--force', '--sign', '-', join(work, 'Swarm.app')], { timeout: 60000 })
    if (!signed.ok) return { error: `The window could not be signed: ${signed.err}` }
    if (existsSync(app)) renameSync(app, join(work, 'old.app'))
    renameSync(join(work, 'Swarm.app'), app)
    const old = join(folder(), `Agent Hub${hub ? ` ${hub}` : ''}.app`); try { if (readFileSync(join(old, 'Contents', 'Info.plist'), 'utf8').includes(`<string>local.${WAS}.app${hub ? `.${hub}` : ''}</string>`)) rmSync(old, { recursive: true, force: true }) } catch { /* there is none */ }
    return { path: app, fresh: true }
  } finally { rmSync(work, { recursive: true, force: true }) }
}
