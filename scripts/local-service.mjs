// macOS per-user background service. No elevated privileges or external host.
import { spawnSync } from 'node:child_process';
import { realpathSync, existsSync, mkdirSync, readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

if (process.platform !== 'darwin') throw new Error('Use npm run monitor on this operating system.');
const root = fileURLToPath(new URL('../', import.meta.url));
const label = 'local.internradar.monitor';
const domain = 'gui/' + process.getuid();
const plist = join(homedir(), 'Library', 'LaunchAgents', label + '.plist');
const action = process.argv[2];
const launch = (...args) => spawnSync('/bin/launchctl', args, { encoding: 'utf8' });
const loaded = () => launch('print', domain + '/' + label).status === 0;
const xml = str => str.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
if (existsSync(plist) && !readFileSync(plist,'utf8').includes('<string>' + xml(root) + '</string>')) {
  throw new Error('A different project already owns this service.');
}
if (action === 'stop') {
  if (loaded()) {
    const result = launch('bootout', domain + '/' + label);
    if (result.status) throw new Error(result.stderr);
  }
  if (existsSync(plist)) unlinkSync(plist);
  console.log('Stopped InternRadar and removed automatic startup.');
} else if (action === 'start') {
  if (loaded()) { console.log('InternRadar is already registered.'); process.exit(0); }
  mkdirSync(join(root,'.radar'), { recursive: true });
  mkdirSync(join(homedir(),'Library','LaunchAgents'), { recursive: true });
  const binary = ['/opt/homebrew/bin/node', '/usr/local/bin/node'].find(bin =>
    existsSync(bin) && realpathSync(bin) === realpathSync(process.execPath)) || process.execPath;
  const log = xml(join(root,'.radar','service.log'));
  const config = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>Label</key><string>${label}</string>
<key>WorkingDirectory</key><string>${xml(root)}</string>
<key>ProgramArguments</key><array><string>${xml(binary)}</string><string>scripts/run-monitor.mjs</string></array>
<key>EnvironmentVariables</key><dict><key>HOST</key><string>127.0.0.1</string><key>PORT</key><string>4317</string></dict>
<key>KeepAlive</key><true/>
<key>RunAtLoad</key><true/>
<key>ThrottleInterval</key><integer>15</integer>
<key>StandardOutPath</key><string>${log}</string>
<key>StandardErrorPath</key><string>${log}</string>
</dict></plist>`;
  writeFileSync(plist, config, { mode: 0o600 });
  const result = launch('bootstrap', domain, plist);
  if (result.status) throw new Error(result.stderr);
  console.log('Registered InternRadar for this Mac user at login.');
} else throw new Error('Expected start or stop.');
