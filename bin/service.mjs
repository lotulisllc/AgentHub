#!/usr/bin/env node
// Starts the hub at login on a Mac:  node bin/service.mjs install | remove | status
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { hubDir, hubName, newService, oldService, plistOf, service, settings } from '../hub/config.mjs'

if (process.platform !== 'darwin') { console.error('This command is for macOS. Elsewhere, run "npm start" from your own service manager.'); process.exit(1) }
const top = join(dirname(fileURLToPath(import.meta.url)), '..'), name = hubName(), label = newService()
if (name) settings() // it must be there
const log = name ? join(hubDir(), 'hub.log') : join(top, 'hub.log')
const plist = plistOf(label), domain = `gui/${process.getuid()}`
const x = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const ctl = (...a) => spawnSync('launchctl', a, { encoding: 'utf8' })
const old = () => { ctl('bootout', `${domain}/${oldService()}`); rmSync(plistOf(oldService()), { force: true }) }
const what = process.argv[2]
if (what === 'install') {
  mkdirSync(dirname(plist), { recursive: true })
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>ProgramArguments</key><array><string>${x(process.execPath)}</string><string>${x(join(top, 'hub', 'server.mjs'))}</string></array>
${name ? `<key>EnvironmentVariables</key><dict><key>SWARM_NAME</key><string>${name}</string></dict>
` : ''}<key>RunAtLoad</key><true/><key>KeepAlive</key><true/><key>ThrottleInterval</key><integer>10</integer>
<key>StandardOutPath</key><string>${x(log)}</string><key>StandardErrorPath</key><string>${x(log)}</string>
</dict></plist>
`)
  old(); ctl('bootout', `${domain}/${label}`)
  let r; for (let n = 0; n < 10; n += 1) { r = ctl('bootstrap', domain, plist); if (r.status === 0) break; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500) }
  console.log(r.status === 0 ? 'Swarm is running and starts at login.' : `Could not start it: ${r.stderr}`); process.exit(r.status ? 1 : 0)
} else if (what === 'remove') { old(); ctl('bootout', `${domain}/${label}`); if (existsSync(plist)) rmSync(plist); console.log('Removed.') }
else console.log(ctl('print', `${domain}/${service()}`).status === 0 ? 'Running' : 'Not running')
