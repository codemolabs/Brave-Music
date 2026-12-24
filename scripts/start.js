const { spawn } = require('child_process');
const path = require('path');

const rootDir = path.resolve(__dirname, '..');
const electronPath = require('electron');
const env = { ...process.env };
delete env.ELECTRON_RUN_AS_NODE;
delete env.CHROME_DESKTOP;
delete env.GIO_LAUNCHED_DESKTOP_FILE;
delete env.GIO_LAUNCHED_DESKTOP_FILE_PID;

if (process.platform === 'linux') {
  const bundledBinDir = path.join(rootDir, 'backend', 'bin');
  env.PATH = [bundledBinDir, '/usr/local/bin', '/usr/bin', '/bin', env.PATH || '']
    .filter(Boolean)
    .join(path.delimiter);
  env.LD_LIBRARY_PATH = [bundledBinDir, env.LD_LIBRARY_PATH || '']
    .filter(Boolean)
    .join(path.delimiter);
  env.NO_AT_BRIDGE ||= '1';
}

const child = spawn(electronPath, [path.join(rootDir, 'main.js'), ...process.argv.slice(2)], {
  cwd: rootDir,
  env,
  stdio: 'inherit',
  windowsHide: false
});

child.on('error', (error) => {
  console.error('[Brave Music] Could not start the embedded Chromium runtime:', error.message);
  process.exitCode = 1;
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exitCode = code ?? 1;
});
