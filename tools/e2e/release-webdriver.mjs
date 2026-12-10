import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, unlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const [appArg, driverArg] = process.argv.slice(2);
if (process.platform !== 'win32' || !appArg || !driverArg) {
  throw Error(
    'Usage on Windows: node tools/e2e/release-webdriver.mjs <packaged app exe> <msedgedriver.exe>',
  );
}
const app = resolve(appArg);
const evidence = await mkdtemp(join(tmpdir(), 'hs-release-webdriver-'));
const dataDir = join(evidence, 'data');
const fixture = join(evidence, 'Projeto Árvore sem Git');
const sample = join(fixture, 'amostra.ts');
const initialText = '// Harness Studio · ação\n';
await mkdir(fixture);
await writeFile(sample, initialText);
const pipe = `\\\\.\\pipe\\hs-release-webdriver-${randomUUID()}`;

// Seed the isolated database before the supervised package starts.
const { runCoreMain } = await import(pathToFileURL(join(dirname(app), 'core/main.mjs')).href);
const seed = await runCoreMain({
  dataDir,
  pipePath: `${pipe}-seed`,
  readers: {},
  parentPid: null,
  installSignalHandlers: false,
  stdout() {},
});
let project;
try {
  seed.repos.settings.set('locale', 'pt-BR');
  project = seed.projects.open((await seed.projects.add(fixture)).id);
} finally {
  await seed.close();
}

async function reserveLocalPort() {
  const server = createServer();
  await new Promise((resolve, reject) =>
    server.listen(0, '127.0.0.1', resolve).once('error', reject),
  );
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function eventually(label, check) {
  const deadline = Date.now() + 15_000;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await delay(150);
  }
  throw Error(`Timed out: ${label}`, { cause: lastError });
}

async function withCoreRpc(action, tokenOverride) {
  const token = (tokenOverride ?? (await readFile(join(dataDir, 'core.token'), 'utf8'))).trim();
  const socket = createConnection(pipe);
  const responses = new Map();
  let pending = '';
  let id = 0;
  socket.setEncoding('utf8');
  socket.on('error', (error) => {
    for (const { reject } of responses.values()) reject(error);
  });
  socket.on('data', (chunk) => {
    pending += chunk;
    let newline = pending.indexOf('\n');
    while (newline >= 0) {
      const message = JSON.parse(pending.slice(0, newline));
      pending = pending.slice(newline + 1);
      responses.get(message.id)?.resolve(message);
      newline = pending.indexOf('\n');
    }
  });
  const rpc = async (method, params) => {
    const requestId = ++id;
    const response = await new Promise((resolve, reject) => {
      const timer = setTimeout(reject, 5_000, Error(`Core RPC timed out: ${method}`));
      responses.set(requestId, {
        resolve: (result) => {
          clearTimeout(timer);
          resolve(result);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      socket.write(`${JSON.stringify({ jsonrpc: '2.0', id: requestId, method, params })}\n`);
    }).finally(() => responses.delete(requestId));
    if (response.error) throw Error(response.error.message);
    return response.result;
  };
  try {
    await rpc('core.hello', { token, client: 'release-webdriver', protocolVersion: 1 });
    return await action(rpc);
  } finally {
    socket.destroy();
  }
}

const debugPort = await reserveLocalPort();
let driverPort = await reserveLocalPort();
while (driverPort === debugPort) driverPort = await reserveLocalPort();
const shell = spawn(app, [], {
  windowsHide: true,
  env: {
    ...process.env,
    HARNESS_STUDIO_DISABLE_PROVIDER_READS: '1',
    HARNESS_STUDIO_DATA_DIR: dataDir,
    HARNESS_STUDIO_PIPE: pipe,
    WEBVIEW2_USER_DATA_FOLDER: join(evidence, 'webview'),
    WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-debugging-address=127.0.0.1`,
  },
});
const driver = spawn(resolve(driverArg), [`--port=${driverPort}`, '--allowed-ips=127.0.0.1'], {
  windowsHide: true,
  stdio: 'ignore',
});
let spawnError;
shell.on('error', (error) => {
  spawnError = error;
});
driver.on('error', (error) => {
  spawnError = error;
});

let session;
async function request(path, method = 'GET', body) {
  const response = await fetch(`http://127.0.0.1:${driverPort}${path}`, {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
    headers: { 'Content-Type': 'application/json' },
    signal: AbortSignal.timeout(15_000),
  });
  const { value } = await response.json();
  if (!response.ok || value?.error) throw Error(value?.message ?? `HTTP ${response.status}`);
  return value;
}

const checks = [];
const command = (path, method, body) => request(`/session/${session}${path}`, method, body);
const execute = (script, ...args) => command('/execute/sync', 'POST', { script, args });
async function findElement(selector) {
  const element = await eventually(selector, () =>
    command('/element', 'POST', { using: 'css selector', value: selector }),
  );
  return element['element-6066-11e4-a52e-4f735466cecf'];
}
async function click(selector) {
  await command(`/element/${await findElement(selector)}/click`, 'POST', {});
}
async function press(control, key) {
  await command('/actions', 'POST', {
    actions: [
      {
        id: 'qa-keys',
        type: 'key',
        actions: [
          { type: 'keyDown', value: control },
          { type: 'keyDown', value: key },
          { type: 'keyUp', value: key },
          { type: 'keyUp', value: control },
        ],
      },
    ],
  });
}
async function clickText(label, selector = 'button') {
  await eventually(label, () =>
    execute(
      `
    const match = [...document.querySelectorAll(arguments[1])].find((el) =>
      el.getClientRects().length && (el.getAttribute('aria-label') || el.textContent).trim() === arguments[0]);
    if (!match) return false;
    match.dataset.hsDriver = arguments[0];
    return true;`,
      label,
      selector,
    ),
  );
  await click(`[data-hs-driver="${label}"]`);
}
const button = (label) => clickText(label);
async function screenshot(name) {
  await writeFile(
    join(evidence, `${name}.png`),
    Buffer.from(await command('/screenshot'), 'base64'),
  );
}

try {
  await eventually('WebDriver status', () => request('/status'));
  if (spawnError) throw spawnError;
  await eventually(
    'WebView2 startup',
    async () => (await fetch(`http://127.0.0.1:${debugPort}/json/list`)).ok,
  );
  const result = await request('/session', 'POST', {
    capabilities: {
      alwaysMatch: {
        browserName: 'webview2',
        'ms:edgeOptions': { debuggerAddress: `127.0.0.1:${debugPort}` },
      },
    },
  });
  session = result.sessionId;
  await eventually('three global circles', () =>
    execute('return document.querySelectorAll("header [data-testid^=quota-orb-]").length === 3'),
  );
  checks.push('Three global quota circles rendered');

  const csp = await execute(`
    return new Promise(resolve => {
      const node = document.createElement('script');
      const timeout = setTimeout(() => resolve(null), 3000);
      document.addEventListener('securitypolicyviolation', event => {
        if (event.blockedURI === 'inline' && event.effectiveDirective.startsWith('script-src')) {
          clearTimeout(timeout);
          resolve({ directive: event.effectiveDirective, policy: event.originalPolicy });
        }
      });
      node.textContent = 'document.documentElement.dataset.hsCspFixture = "executed"';
      document.head.append(node);
      node.remove();
    });
  `);
  assert.ok(csp, 'the bundled policy must block unsigned inline scripts');
  assert.match(csp.policy, /connect-src\s+ipc:/);
  assert.doesNotMatch(csp.policy.match(/script-src[^;]*/)?.[0] ?? '', /unsafe-inline|unsafe-eval/);
  assert.equal(
    await execute('return document.documentElement.dataset.hsCspFixture ?? null;'),
    null,
  );
  await eventually('bundled fonts loaded under the CSP', () =>
    execute(`return document.fonts.ready.then(() =>
      [...document.fonts].some(font => font.family.includes('Inter Tight') && font.status === 'loaded'))`),
  );
  checks.push('Release CSP blocked an unsigned inline script and loaded bundled fonts');
  const desktopError = (method, params) =>
    execute(
      'return window.__TAURI_INTERNALS__.invoke("core_call", { method: arguments[0], params: arguments[1] }).then(() => null, error => error.data?.code);',
      method,
      params,
    );
  assert.equal(await desktopError('desktop.fixture.unknown', {}), 'E_DESKTOP_NOT_AUTHORIZED');
  assert.equal(await desktopError('settings.get', { key: 1 }), 'E_INVALID_PARAMS');
  checks.push('The packaged desktop rejected an unlisted method and malformed settings parameters');

  await eventually('authorized tool client sees the isolated registry', () =>
    withCoreRpc(async (rpc) =>
      (await rpc('projects.list', {})).some((entry) => entry.id === project.id),
    ),
  );
  await eventually('Unicode project loaded', () =>
    execute('return document.body.innerText.includes("Projeto Árvore sem Git")'),
  );
  if (
    !(await execute(
      'return document.querySelector(\'button[aria-label="Explorer"]\')?.getAttribute("aria-pressed") === "true";',
    ))
  ) {
    await button('Explorer');
  }
  await button('amostra.ts');
  await eventually('text read from the Unicode path', () =>
    execute('return document.querySelector(".cm-content")?.textContent.includes("ação")'),
  );
  checks.push('Opened the source file from Explorer in the Unicode project without Git');
  await screenshot('explorer-editor');

  const activeEditor = '[data-tab-panel]:not([hidden]) .cm-content';
  await execute(
    'return window.__TAURI_INTERNALS__.invoke("fs_watch_project", { rootPath: arguments[0], projectId: arguments[1] });',
    project.rootPath,
    project.id,
  );
  const watcherChange = '// alteração externa com editor limpo\n';
  await writeFile(sample, watcherChange);
  await eventually('watcher reloads the clean editor', () =>
    execute(
      'return document.querySelector(arguments[0])?.textContent.includes(arguments[1]);',
      activeEditor,
      watcherChange.trim(),
    ),
  );
  checks.push('The packaged watcher refreshed the clean editor after an external change');

  const tokenPath = join(dataDir, 'core.token');
  const originalToken = await readFile(tokenPath, 'utf8');
  const concurrentShell = spawn(app, [], {
    windowsHide: true,
    env: {
      ...process.env,
      HARNESS_STUDIO_DISABLE_PROVIDER_READS: '1',
      HARNESS_STUDIO_DATA_DIR: dataDir,
      HARNESS_STUDIO_PIPE: pipe,
      WEBVIEW2_USER_DATA_FOLDER: join(evidence, 'webview-concurrent'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '',
    },
  });
  try {
    await eventually('concurrent shell cannot claim the active endpoint', async () =>
      (await readFile(join(dataDir, 'logs', 'core-stderr.log'), 'utf8')).includes('EADDRINUSE'),
    );
    assert.equal(await readFile(tokenPath, 'utf8'), originalToken);
    assert.deepEqual(await withCoreRpc((rpc) => rpc('core.ping', {})), { ok: true });
    checks.push('A concurrent packaged shell could not replace the endpoint or its current token');
  } finally {
    if (concurrentShell.exitCode === null) concurrentShell.kill();
  }
  await execute('return window.__TAURI_INTERNALS__.invoke("core_restart");');
  await eventually('the restarted core publishes a fresh token', async () => {
    if ((await readFile(tokenPath, 'utf8')) === originalToken) return false;
    return await execute(
      'return window.__TAURI_INTERNALS__.invoke("core_status").then(status => status.state === "ready");',
    );
  });
  await assert.rejects(
    withCoreRpc((rpc) => rpc('core.ping', {}), originalToken),
    /invalid token/,
  );
  assert.deepEqual(await withCoreRpc((rpc) => rpc('core.ping', {})), { ok: true });
  checks.push('Restart rotated the tool token and rejected the previous credential');
  const recoveredChange = '// alteração após reinício do core';
  let nextWrite = 0;
  await eventually('automatic watcher recovery after core restart', async () => {
    if (
      await execute(
        'return document.querySelector(arguments[0])?.textContent.includes(arguments[1]);',
        activeEditor,
        recoveredChange,
      )
    )
      return true;
    if (Date.now() >= nextWrite) {
      await writeFile(sample, `${recoveredChange} ${Date.now()}\n`);
      nextWrite = Date.now() + 800;
    }
    return false;
  });
  checks.push('The selected and still registered project resumed watching after a core restart');
  await command(`/element/${await findElement(activeEditor)}/value`, 'POST', {
    text: '// local draft',
  });
  await eventually('editor buffer is dirty', () =>
    execute('return Boolean(document.querySelector("[data-testid=tab-dirty]"))'),
  );
  const external = '// versão externa\n';
  await writeFile(sample, external);
  await press('\uE009', 's');
  await clickText('Comparar', '[role=alertdialog] button');
  await eventually('both conflict versions rendered', () =>
    execute(`
    const diff = document.querySelector('[data-testid=disk-compare]');
    return diff?.textContent.includes('versão externa') && diff.textContent.includes('local draft');`),
  );
  assert.equal(await readFile(sample, 'utf8'), external);
  await screenshot('conflict-comparison');
  await button('Fechar comparação');
  await button('Recarregar do disco');
  await clickText('Cancelar', '[role=alertdialog] button');
  assert.equal(
    await execute(
      'return document.querySelector(arguments[0]).textContent.includes("local draft")',
      activeEditor,
    ),
    true,
  );
  await button('Recarregar do disco');
  await clickText('Descartar e recarregar', '[role=alertdialog] button');
  await eventually('reload restored disk text', () =>
    execute(
      'return document.querySelector(arguments[0])?.textContent.includes("versão externa")',
      activeEditor,
    ),
  );
  checks.push(
    'Conflict comparison preserved the disk and cancel preserved the draft before confirmed reload',
  );

  const recreatedDraft = '// rascunho após remoção';
  await command(`/element/${await findElement(activeEditor)}/value`, 'POST', {
    text: recreatedDraft,
  });
  await eventually('editor has a draft before deletion', () =>
    execute('return Boolean(document.querySelector("[data-testid=tab-dirty]"))'),
  );
  const expectedRecreated = await execute(
    'return [...document.querySelectorAll(arguments[0] + " .cm-line")].map(line => line.textContent).join("\\n");',
    activeEditor,
  );
  assert.ok(expectedRecreated.includes(recreatedDraft));
  await unlink(sample);
  await press('\uE009', 's');
  await clickText('Sobrescrever', '[role=alertdialog] button');
  await eventually(
    'confirmed draft recreated the file',
    async () => (await readFile(sample, 'utf8')) === expectedRecreated,
  );
  checks.push('The packaged editor recreated an externally deleted file after confirmation');

  await button('Configurações');
  await clickText('Abrir Configurações', '[role=menuitem]');
  await clickText('Escuro', 'label');
  const ground = () =>
    execute(
      'return getComputedStyle(document.documentElement).getPropertyValue("--ground").trim()',
    );
  await eventually('dark theme', () =>
    execute('return document.documentElement.dataset.theme === "dark"'),
  );
  const darkGround = await ground();
  await clickText('Claro', 'label');
  await eventually('light theme', () =>
    execute('return document.documentElement.dataset.theme === "light"'),
  );
  assert.notEqual(await ground(), darkGround);
  checks.push('Switching dark to light changed the computed ground color');
  await screenshot('settings-light');

  await button('Routing');
  await eventually('Routing v2 matrix', () =>
    execute('return document.body.innerText.includes("Matriz de roteamento")'),
  );
  await button('Aplicar (0 tokens)');
  await eventually('Routing v2 policy applied', () =>
    execute(
      'return document.querySelector("[data-testid=routing-version-badge]")?.textContent === "v1"',
    ),
  );
  assert.match(
    await readFile(join(fixture, '.harness-studio', 'routing.yaml'), 'utf8'),
    /^version: 2/m,
  );
  await button('Simular (0 tokens)');
  await eventually('Routing preview result', () =>
    execute(
      'return [...document.querySelectorAll("[aria-live=polite]")].some(el => el.textContent.includes("gpt-6.1-terra"))',
    ),
  );
  checks.push('Applied and simulated a schema v2 routing policy from the packaged shell');
  await screenshot('routing-studio');

  await button('Harness Studio · abrir o Dispatcher');
  const textarea = await eventually('Dispatcher text area', () =>
    command('/element', 'POST', {
      using: 'css selector',
      value: 'textarea[aria-label="Mensagem para o Dispatcher"]',
    }),
  );
  const editorId = textarea['element-6066-11e4-a52e-4f735466cecf'];
  await command(`/element/${editorId}/value`, 'POST', { text: 'rascunho Unicode' });
  await button('Encaixar o Dispatcher aqui');
  await eventually('docked Dispatcher draft', () =>
    execute(
      'return document.querySelector("textarea[aria-label=\\"Mensagem para o Dispatcher\\"]")?.value === "rascunho Unicode"',
    ),
  );
  await button('Devolver o Dispatcher às abas');
  await eventually('restored Dispatcher draft', () =>
    execute(
      'return document.querySelector("textarea[aria-label=\\"Mensagem para o Dispatcher\\"]")?.value === "rascunho Unicode"',
    ),
  );
  checks.push('Dispatcher draft preserved after docking and restoring');
  await screenshot('dispatcher-restored');

  const gitEnv = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: 'NUL' };
  const git = (...args) =>
    execFileSync('git', args, { cwd: fixture, env: gitEnv, windowsHide: true, stdio: 'ignore' });
  git('-c', 'init.templateDir=', 'init');
  git(
    '-c',
    'user.name=Harness Studio QA',
    '-c',
    'user.email=qa@example.invalid',
    'commit',
    '--allow-empty',
    '--no-gpg-sign',
    '-m',
    'E2E fixture',
  );
  const prompts = [
    ['Quanto tenho disponível?', 'quota'],
    ['O que mudou?', 'changes'],
    ['O que foi validado?', 'validated'],
    ['O que falta na Spec?', 'pending'],
  ];
  for (const [label, intent] of prompts) {
    await button(label);
    await eventually(`Zero-Cota ${intent}`, () =>
      execute(
        'return [...document.querySelectorAll("[data-testid=chat-answer-card]")].some(card => card.dataset.intent === arguments[0])',
        intent,
      ),
    );
  }
  checks.push(
    'All four Zero-Cota prompts rendered local answers after initializing Git in the fixture',
  );
  await screenshot('zero-cota');

  await assert.rejects(
    withCoreRpc((rpc) => rpc('projects.remove', { id: project.id })),
    /requires the supervised Harness Studio desktop/,
  );
  const listed = await withCoreRpc((rpc) => rpc('projects.list', {}));
  assert.ok(listed.some((entry) => entry.id === project.id));
  checks.push('The tool token can read the packaged registry and cannot remove a project');
  const report = {
    app,
    sha256: createHash('sha256')
      .update(await readFile(app))
      .digest('hex'),
    webviewVersion: result.capabilities.browserVersion,
    evidence,
    checks,
    csp,
    providerReadsDisabled: true,
  };
  await writeFile(join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
} finally {
  if (session) {
    await execute(
      "void window.__TAURI_INTERNALS__.invoke('plugin:window|close', { label: 'main' });",
    ).catch(() => {});
    await command('', 'DELETE').catch(() => {});
  }
  if (shell.exitCode === null && shell.pid) {
    await Promise.race([new Promise((resolve) => shell.once('exit', resolve)), delay(3_000)]);
    if (shell.exitCode === null) shell.kill();
  }
  if (driver.exitCode === null && driver.pid) driver.kill();
}
