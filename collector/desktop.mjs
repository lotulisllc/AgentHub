// On a Mac, a program started over SSH cannot open the login keychain, where agents keep their sign-in. So what an SSH
// connection starts is handed to the desktop session of the same person, through macOS's own launcher.
import { rmSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { run } from './util.mjs'

const x = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '')
const domain = () => `gui/${process.getuid()}`
const KEEP = ['AGENT_HUB_COLLECTOR', 'CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'VIBE_HOME'] // where settings and sign-ins are, when set
export const overSsh = () => process.platform === 'darwin' && !!process.env.SSH_CONNECTION
/** Starts Node with `args` in the desktop session. False when nobody is logged in there, or it could not be done. */
export async function inDesktop(label, args, { cwd, plist, out = '/dev/null' }) {
  const env = { PATH: process.env.PATH || '', AGENT_HUB_JOB: label, ...(process.env.LANG ? { LANG: process.env.LANG } : {}), ...Object.fromEntries(KEEP.filter((k) => process.env[k]).map((k) => [k, resolve(process.env[k])])) } // it runs from another folder
  writeFileSync(plist, `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict><key>Label</key><string>${x(label)}</string><key>RunAtLoad</key><true/><key>ProcessType</key><string>Interactive</string>
<key>ProgramArguments</key><array>${[process.execPath, ...args].map((a) => `<string>${x(a)}</string>`).join('')}</array>
<key>EnvironmentVariables</key><dict>${Object.entries(env).map(([k, v]) => `<key>${k}</key><string>${x(v)}</string>`).join('')}</dict>
<key>WorkingDirectory</key><string>${x(cwd)}</string><key>StandardOutPath</key><string>${x(out)}</string><key>StandardErrorPath</key><string>/dev/null</string></dict></plist>
`, { mode: 0o600 })
  const r = await run('launchctl', ['bootstrap', domain(), plist], { timeout: 10000 })
  rmSync(plist, { force: true })
  return r.ok
}
/** Takes a job that has ended off macOS's list. It ends the job too, so a job calls this last. */
export const leaveDesktop = (label) => run('launchctl', ['bootout', `${domain()}/${label}`], { timeout: 10000 })
