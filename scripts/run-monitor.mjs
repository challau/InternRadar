import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';

let child;
let awake;
let stopping = false;
let retry;
let delay = 1000;

function start() {
  if (stopping) return;
  const keepAwake = process.platform === 'darwin' && existsSync('/usr/bin/caffeinate');
  const started = Date.now();
  child = spawn(process.execPath, ['server/index.js'], {
    stdio: 'inherit',
    env: { ...process.env, PORT: process.env.PORT || '4317' },
  });
  if (keepAwake && child.pid) {
    awake = spawn('/usr/bin/caffeinate', ['-i', '-w', String(child.pid)], { stdio: 'ignore' });
    awake.on('error', error => console.error('Could not prevent idle sleep:', error.message));
  }
  child.once('error', error => console.error('Could not start local server:', error.message));
  child.once('close', code => {
    awake?.kill();
    awake = null;
    child = null;
    if (stopping) process.exit(0);
    if (Date.now() - started > 60_000) delay = 1000;
    console.error(`Local server exited (${code}); retrying in ${delay / 1000}s.`);
    retry = setTimeout(start, delay);
    delay = Math.min(30_000, delay * 2);
  });
}

function stop() {
  stopping = true;
  clearTimeout(retry);
  if (child) child.kill('SIGTERM');
  else process.exit(0);
}

process.on('SIGINT', stop);
process.on('SIGTERM', stop);
start();
