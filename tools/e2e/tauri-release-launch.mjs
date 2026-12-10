import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const argv = process.argv.slice(2);
if (process.platform !== 'win32' || argv.length !== 3) {
  throw Error(
    'Usage on Windows: node tools/e2e/tauri-release-launch.mjs <app.exe> <tauri-driver.exe> <msedgedriver.exe>',
  );
}
const [app, tauriDriver, nativeDriver] = argv.map((arg) => resolve(arg));
const evidence = await mkdtemp(join(tmpdir(), 'hs-tauri-driver-release-'));
const dataDir = join(evidence, 'data');
const tokenPath = join(dataDir, 'core.token');
const webviewDir = join(evidence, 'webview');
const pipe = `\\\\.\\pipe\\hs-tauri-driver-release-${randomUUID()}`;
const fixture = join(evidence, 'Projeto Tauri Árvore');
await mkdir(fixture);
await writeFile(join(fixture, 'prova.txt'), 'Leitura local · tauri-driver\n');
const { runCoreMain } = await import(pathToFileURL(join(dirname(app), 'core/main.mjs')).href);
const seed = await runCoreMain({
  dataDir,
  tokenPath,
  pipePath: `${pipe}-seed`,
  readers: {},
  parentPid: null,
  installSignalHandlers: false,
  stdout() {},
});
try {
  seed.repos.settings.set('locale', 'pt-BR');
  seed.projects.open((await seed.projects.add(fixture)).id);
} finally {
  await seed.close();
}

async function port() {
  const server = createServer();
  await new Promise((done, fail) => server.listen(0, '127.0.0.1', done).once('error', fail));
  const assigned = server.address().port;
  await new Promise((done, fail) => server.close((error) => (error ? fail(error) : done())));
  return assigned;
}
const proxyPort = await port();
let edgePort = await port();
while (edgePort === proxyPort) edgePort = await port();
const env = {
  ...process.env,
  HARNESS_STUDIO_DATA_DIR: dataDir,
  HARNESS_STUDIO_TOKEN_FILE: tokenPath,
  HARNESS_STUDIO_PIPE: pipe,
  HARNESS_STUDIO_DISABLE_PROVIDER_READS: '1',
  WEBVIEW2_USER_DATA_FOLDER: webviewDir,
};
delete env.WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS;
const proxy = spawn(
  tauriDriver,
  ['--port', String(proxyPort), '--native-port', String(edgePort), '--native-driver', nativeDriver],
  { env, windowsHide: true, stdio: ['ignore', 'ignore', 'inherit'] },
);
let launchError;
proxy.on('error', (error) => {
  launchError = error;
});

async function until(description, operation) {
  const end = Date.now() + 20_000;
  let failure;
  do {
    if (launchError) throw launchError;
    if (proxy.exitCode !== null) throw Error(`tauri-driver exited (${proxy.exitCode})`);
    try {
      const value = await operation();
      if (value) return value;
    } catch (error) {
      failure = error;
    }
    await delay(100);
  } while (Date.now() < end);
  throw Error(`Timed out: ${description}`, { cause: failure });
}

function ownerOf(portNumber) {
  const content = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 5000,
  });
  const rows = content.split('\n').map((line) => line.trim().split(/\s+/));
  const owner = rows.find((row) => row[1] === `127.0.0.1:${portNumber}` && row[2] === '0.0.0.0:0');
  return owner ? Number(owner[4]) : null;
}

function childrenOf(pid) {
  const listing = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${pid}' | Select-Object ProcessId,Name,ExecutablePath | ConvertTo-Json -Compress`,
    ],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 },
  );
  return listing.trim() ? [].concat(JSON.parse(listing)) : [];
}

async function request(path, method = 'GET', body) {
  const response = await fetch(`http://127.0.0.1:${proxyPort}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const { value } = await response.json();
  if (!response.ok || value?.error) throw Error(value?.message ?? `HTTP ${response.status}`);
  return value;
}
function exited(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    throw error;
  }
}

let session;
try {
  const proxyOwner = await until('tauri-driver listener', () => ownerOf(proxyPort));
  assert.equal(proxyOwner, proxy.pid);
  const edgeOwner = await until('Edge WebDriver listener', () => ownerOf(edgePort));
  assert.ok(
    childrenOf(proxy.pid).some(
      (child) =>
        child.ProcessId === edgeOwner &&
        child.ExecutablePath?.toLowerCase() === nativeDriver.toLowerCase(),
    ),
  );
  const result = await request('/session', 'POST', {
    capabilities: { alwaysMatch: { 'tauri:options': { application: app } } },
  });
  session = result.sessionId;
  const execute = (script, ...args) =>
    request(`/session/${session}/execute/sync`, 'POST', { script, args });
  const shell = await until('owned release process', () =>
    childrenOf(edgeOwner).find(
      (child) => child.ExecutablePath?.toLowerCase() === app.toLowerCase(),
    ),
  );
  await until('supervised core available', () =>
    execute(
      'return window.__TAURI_INTERNALS__.invoke("core_status").then(s => s.state === "ready");',
    ),
  );
  const token = (await readFile(tokenPath, 'utf8')).trim();
  assert.match(token, /^[0-9a-f]{64}$/);
  await until('isolated project hydrated', () =>
    execute('return document.body.innerText.includes("Projeto Tauri Árvore");'),
  );
  await execute(`
    const explorer = document.querySelector('button[aria-label="Explorer"]');
    if (explorer?.getAttribute('aria-pressed') !== 'true') explorer?.click();
  `);
  await until('isolated file listed and opened', () =>
    execute(`
    const file = [...document.querySelectorAll('button')].find(button =>
      button.getClientRects().length && button.textContent.trim() === 'prova.txt');
    if (!file) return false;
    file.click();
    return true;
  `),
  );
  await until('tauri-driver read the expected fixture', () =>
    execute(
      'return document.querySelector(".cm-content")?.textContent.includes("Leitura local · tauri-driver");',
    ),
  );
  const children = childrenOf(shell.ProcessId);
  assert.ok(children.some((entry) => entry.Name === 'node.exe'));
  assert.ok(children.some((entry) => entry.Name === 'msedgewebview2.exe'));
  await execute(
    "void window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' });",
  ).catch((error) => {
    if (!exited(shell.ProcessId)) throw error;
  });
  await until('app and recorded children closed', () =>
    [shell, ...children].every((item) => exited(item.ProcessId)),
  );
  const report = {
    evidence,
    appSha256: createHash('sha256')
      .update(await readFile(app))
      .digest('hex'),
    coreSha256: createHash('sha256')
      .update(await readFile(join(dirname(app), 'core/main.mjs')))
      .digest('hex'),
    browserVersion: result.capabilities.browserVersion,
    path: 'tauri:options.application',
    scope: [
      'launch',
      'core ready',
      'isolated Unicode project',
      'Explorer',
      'recorded process exit',
    ],
    providerReadsDisabled: true,
  };
  await writeFile(join(evidence, 'tauri-driver.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  if (session) await request(`/session/${session}`, 'DELETE').catch(() => {});
  // tauri-driver's Windows job owns the underlying driver and the test app.
  if (proxy.pid && proxy.exitCode === null) proxy.kill();
}
