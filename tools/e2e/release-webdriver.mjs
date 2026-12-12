import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readdir, readFile, unlink, writeFile } from 'node:fs/promises';
import { createConnection, createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { captureWorkspaceMatrix } from './workspace-matrix.mjs';

const [appArg, driverArg, ...flags] = process.argv.slice(2);
const supportedFlags = new Set([
  '--native',
  '--native-picker',
  '--native-verify',
  '--matrix',
  '--radar',
  '--fixture-runs',
  '--private-tools',
  '--operations',
  '--intelligence',
  '--planned',
  '--setup-upgrade',
  '--direct-fixture',
  '--acceptance',
  '--live-codex',
  '--live-claude',
  '--live-antigravity',
]);
const pilots = {
  codex: { model: 'gpt-6-luna', turns: 1 },
  claude: { model: 'claude-sonnet-5-5', turns: 2, attestation: 'usage_credits_off' },
  antigravity: { model: 'gemini-4-hydrogen', turns: 2, attestation: 'ai_credit_overages_never' },
};
const liveProviders = Object.keys(pilots).filter((id) => flags.includes(`--live-${id}`));
const liveProvider = liveProviders[0];
const livePilot = pilots[liveProvider];
const livePlanPath = process.env.HS_QA_LIVE_PLAN;
const acceptance = flags.includes('--acceptance');
async function sendAuthorizedTurn(scenario) {
  const { reserveLiveTurn } = await import('./live-budget.mjs');
  const grant = JSON.parse(process.env.HS_QA_AUTHORIZATION ?? 'null');
  const receipt = reserveLiveTurn(
    join(process.env.LOCALAPPDATA, 'HarnessStudio-QA'),
    grant,
    liveProvider,
    scenario,
  );
  await writeFile(join(evidence, `attempt-${receipt.attempt}.json`), JSON.stringify(receipt), {
    flag: 'wx',
  });
  await button('Enviar');
}
const continueFlag = flags.find((flag) =>
  /^--continue-pilot=hs-release-webdriver-[a-z0-9]{6}$/i.test(flag),
);
const verifyHistory = flags.find((flag) =>
  /^--verify-history=hs-release-webdriver-[a-z0-9]{6}$/i.test(flag),
);
const continuedEvidence = (continueFlag ?? verifyHistory)?.split('=')[1];
const operationsEnabled = flags.includes('--operations');
const intelligenceEnabled = flags.includes('--intelligence');
const plannedEnabled = flags.includes('--planned');
const privateTools = flags.includes('--private-tools');
const setupUpgrade = flags.includes('--setup-upgrade');
const directFixture = flags.includes('--direct-fixture');
const upgradeFromApp = process.env.HARNESS_STUDIO_UPGRADE_FROM_EXECUTABLE;
const nativePicker = flags.includes('--native') || flags.includes('--native-picker');
const fixtureRunsEnabled = flags.includes('--fixture-runs');
const nativeVerify =
  fixtureRunsEnabled || flags.includes('--native') || flags.includes('--native-verify');
const matrixEnabled = flags.includes('--matrix');
const radarEnabled = flags.includes('--radar');
if (
  process.platform !== 'win32' ||
  !appArg ||
  !driverArg ||
  flags.some(
    (flag) => flag !== continueFlag && flag !== verifyHistory && !supportedFlags.has(flag),
  ) ||
  (verifyHistory && flags.length !== 1) ||
  (privateTools && flags.length !== 1) ||
  liveProviders.length > 1 ||
  (directFixture && (livePilot || flags.length !== 1 + Number(acceptance))) ||
  (acceptance &&
    ((!livePilot && !directFixture) ||
      (continueFlag && liveProvider !== 'antigravity') ||
      livePlanPath)) ||
  (livePilot && flags.length !== 1 + Number(!!continueFlag) + Number(acceptance)) ||
  (continueFlag && livePilot?.turns !== 2) ||
  (setupUpgrade && (flags.length !== 1 || !upgradeFromApp))
) {
  throw Error(
    'Usage on Windows: node tools/e2e/release-webdriver.mjs <packaged app exe> <msedgedriver.exe> [offline flags] OR --setup-upgrade with HARNESS_STUDIO_UPGRADE_FROM_EXECUTABLE OR one of --live-codex, --live-claude, --live-antigravity. The live flags spend authorized turns. Antigravity requires a current human confirmation in the native dialog.',
  );
}
const app = resolve(appArg);
const evidence = continuedEvidence
  ? join(tmpdir(), continuedEvidence)
  : await mkdtemp(join(tmpdir(), 'hs-release-webdriver-'));
const dataDir = join(evidence, 'data');
const tokenPath = join(dataDir, 'core.token');
const fixture = join(evidence, 'Projeto Árvore sem Git');
const gitFixtureName = 'Projeto Git de teste';
const gitFixture = join(evidence, gitFixtureName);
const sample = join(fixture, 'amostra.ts');
const gitSample = join(gitFixture, 'amostra.ts');
const initialText = '// Harness Studio · ação\n';
const gitText = '// raiz Git independente\n';
if (!continuedEvidence) {
  await mkdir(fixture);
  await mkdir(gitFixture);
  await writeFile(sample, initialText);
  await writeFile(gitSample, gitText);
  if (fixtureRunsEnabled)
    await writeFile(join(gitFixture, 'SPEC.md'), '- [x] AC-1 - Fixture execution\n');
  if (matrixEnabled) {
    await writeFile(join(gitFixture, 'detalhe.ts'), '// Segunda aba da matriz QA-02\n');
  }
  if (nativeVerify) {
    const verifyDir = join(gitFixture, '.harness-studio');
    await mkdir(verifyDir);
    await writeFile(
      join(verifyDir, 'verify.yaml'),
      `version: 1
steps:
  - id: local_fixture
    run: [${JSON.stringify(process.execPath)}, "-e", "console.log('HS_QA_VERIFY_LOCAL')"]
    timeout_s: 10
`,
    );
  }
}
const gitEnv = {
  ...Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^GIT_/i.test(key))),
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_CONFIG_GLOBAL: 'NUL',
};
const git = (...args) =>
  execFileSync('git', args, { cwd: gitFixture, env: gitEnv, windowsHide: true, stdio: 'ignore' });
if (!continuedEvidence) {
  git('-c', 'init.templateDir=', 'init');
  git('add', '--', '.');
  git(
    '-c',
    'user.name=Harness Studio QA',
    '-c',
    'user.email=qa@example.invalid',
    'commit',
    '--no-gpg-sign',
    '-m',
    'E2E fixture',
  );
}
const pipe = `\\\\.\\pipe\\hs-release-webdriver-${randomUUID()}`;

// Seed the isolated database before the supervised package starts.
const seedApp = setupUpgrade ? resolve(upgradeFromApp) : app;
const { runCoreMain } = await import(pathToFileURL(join(dirname(seedApp), 'core/main.mjs')).href);
const seed = await runCoreMain({
  dataDir,
  tokenPath,
  pipePath: `${pipe}-seed`,
  readers: {},
  parentPid: null,
  installSignalHandlers: false,
  stdout() {},
});
let project;
let gitProject;
let interactiveSessionId;
const storageFixture = `HS_QA_STORAGE_${randomUUID()}.ndjson`;
const storageId = '01KEX0TT000000000000000001';
const storageBytes = '{"t":0,"dir":"out","line":"local retention fixture"}\n';
const storageFixturePath = join(dataDir, 'raw', storageFixture);
async function seedProjects() {
  seed.repos.settings.set('locale', 'pt-BR');
  if (radarEnabled) {
    const now = Date.now();
    const iso = (offset) => new Date(now + offset).toISOString();
    const record = (providerId, plan, window, reading) =>
      seed.repos.quota.insertSnapshot({
        providerId,
        plan,
        window,
        bucket: providerId,
        source: 'qa-fixture',
        ...reading,
      });
    record('codex', 'codex:plus', '5h', {
      state: 'observed',
      usedPct: 33,
      remainingFraction: 0.67,
      readAt: iso(-60_000),
      resetsAt: iso(7_200_000),
    });
    record('codex', 'codex:plus', '7d', {
      state: 'observed',
      usedPct: 60,
      remainingFraction: 0.4,
      readAt: iso(-86_400_000),
      resetsAt: iso(-3_600_000),
    });
    record('claude', 'claude:pro', '5h', {
      state: 'observed',
      usedPct: 40,
      remainingFraction: 0.6,
      readAt: iso(-3_600_000),
    });
    record('claude', 'claude:pro', '5h', {
      state: 'unavailable',
      readAt: iso(-60_000),
      reason: 'timeout',
    });
  }
  gitProject = seed.projects.open((await seed.projects.add(gitFixture)).id);
  if (plannedEnabled) {
    const session = seed.repos.sessions.create({
      projectId: gitProject.id,
      provider: 'claude',
      requestedModel: 'interactive',
      role: 'interactive',
      worktree: gitFixture,
    });
    interactiveSessionId = session.id;
    const at = new Date().toISOString();
    const db = seed.repos.productRecords.handle.db;
    await mkdir(dirname(storageFixturePath), { recursive: true });
    await writeFile(storageFixturePath, storageBytes, { flag: 'wx' });
    db.prepare(`INSERT INTO storage_artifacts
    (id,rel_path,class,project_id,sha256,original_bytes,state,created_at)
    VALUES (?,?,'raw_ndjson_stream',?,?,?,'active',?)`).run(
      storageId,
      `raw/${storageFixture}`,
      gitProject.id,
      createHash('sha256').update(storageBytes).digest('hex'),
      Buffer.byteLength(storageBytes),
      new Date(Date.now() - 30 * 86_400_000).toISOString(),
    );
    db.prepare("UPDATE sessions SET state='done',revision=3,ended_at=? WHERE id=?").run(
      at,
      session.id,
    );
    db.prepare(
      'INSERT INTO interactive_sessions (session_id,statusline,started_at) VALUES (?,0,?)',
    ).run(session.id, at);
  }
  project = seed.projects.open((await seed.projects.add(fixture)).id);
  if (setupUpgrade) {
    seed.repos.tasks.create({
      projectId: project.id,
      title: 'Existing upgrade task',
      baseSha: 'UNBORN',
    });
  }
}
try {
  if (continuedEvidence) {
    gitProject = seed.repos.projects.list().find((entry) => entry.rootPath === gitFixture);
    assert.ok(gitProject, 'The prior QA project must exist at the original temporary path');
    if (acceptance || verifyHistory) {
      project = seed.repos.projects.list().find((entry) => entry.rootPath === fixture);
      assert.ok(project, 'Missing original project');
    }
  } else {
    await seedProjects();
  }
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

async function eventually(label, check, timeoutMs = 15_000) {
  const deadline = Date.now() + timeoutMs;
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
  const token = (tokenOverride ?? (await readFile(tokenPath, 'utf8'))).trim();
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
const launchedAt = performance.now();
const isolatedEnv = { ...process.env };
for (const name of Object.keys(isolatedEnv))
  if (name.startsWith('HS_QA_')) delete isolatedEnv[name];
if (directFixture) {
  const bin = join(evidence, 'fixture-bin');
  await mkdir(bin);
  const frames = (
    await readFile(
      new URL('../../fixtures/codex/0.173.0/quota-read/stream.ndjson', import.meta.url),
      'utf8',
    )
  )
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line))
    .filter(({ dir }) => dir === 'in')
    .map(({ line }) => JSON.parse(line));
  const limits = frames.find((frame) => frame.result?.ordinaryUsageAllowed === true).result;
  for (const item of [limits.rateLimits, limits.rateLimitsByLimitId.codex]) {
    item.primary.resetsAt = Math.floor(Date.now() / 1000) + 600;
    item.secondary.resetsAt = Math.floor(Date.now() / 1000) + 3600;
    item.credits.hasCredits = false;
    item.credits.balance = null;
  }
  await writeFile(join(bin, 'limits.json'), JSON.stringify(limits));
  if (acceptance) await writeFile(join(bin, 'acceptance'), 'offline');
  await writeFile(
    join(bin, 'direct-fixture.mjs'),
    await readFile(new URL('./direct-fixture.mjs', import.meta.url)),
  );
  await writeFile(join(bin, 'codex.cmd'), '@node "%~dp0\\direct-fixture.mjs" %*\r\n');
  for (const key of Object.keys(isolatedEnv))
    if (key.toLowerCase() === 'path') delete isolatedEnv[key];
  isolatedEnv.PATH = [
    bin,
    dirname(process.execPath),
    join(process.env.SystemRoot, 'System32'),
  ].join(';');
}
const startShell = () =>
  spawn(app, [], {
    windowsHide: true,
    env: {
      ...isolatedEnv,
      HARNESS_STUDIO_DISABLE_PROVIDER_READS: livePilot || setupUpgrade || directFixture ? '0' : '1',
      HS_MOBILE_ADDRESS: '127.0.0.1',
      HARNESS_STUDIO_DATA_DIR: dataDir,
      HARNESS_STUDIO_PIPE: pipe,
      HARNESS_STUDIO_TOKEN_FILE: tokenPath,
      WEBVIEW2_USER_DATA_FOLDER: join(evidence, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: `--remote-debugging-port=${debugPort} --remote-debugging-address=127.0.0.1`,
    },
  });
let shell = startShell();
const driver = spawn(resolve(driverArg), [`--port=${driverPort}`], {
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
async function request(path, method = 'GET', body, port = driverPort) {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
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
async function press(...keys) {
  await command('/actions', 'POST', {
    actions: [
      {
        id: 'qa-keys',
        type: 'key',
        actions: [
          ...keys.map((value) => ({ type: 'keyDown', value })),
          ...keys.reverse().map((value) => ({ type: 'keyUp', value })),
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
    for (const previous of document.querySelectorAll('[data-hs-driver]')) {
      if (previous.dataset.hsDriver === arguments[0]) delete previous.dataset.hsDriver;
    }
    match.dataset.hsDriver = arguments[0];
    return true;`,
      label,
      selector,
    ),
  );
  await click(`[data-hs-driver="${label}"]`);
}
const button = (label) => clickText(label);

function handleNativeDialog(action, expectedPath) {
  const script = fileURLToPath(new URL('./native-dialog.ps1', import.meta.url));
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-File',
      script,
      '-AppPid',
      String(shell.pid),
      '-AppPath',
      app,
      '-Action',
      action,
      ...(expectedPath ? ['-FixtureRoot', evidence, '-ExpectedPath', expectedPath] : []),
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 45_000 },
  );
}
function snapshotDirectChildren(pid) {
  const output = execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `Get-CimInstance Win32_Process -Filter 'ParentProcessId = ${pid}' | Select-Object ProcessId, Name | ConvertTo-Json -Compress`,
    ],
    { windowsHide: true, encoding: 'utf8', timeout: 10_000 },
  );
  return output.trim() ? [].concat(JSON.parse(output)) : [];
}

function processExited(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    if (error.code === 'ESRCH') return true;
    throw error;
  }
}

function listenerOwners(port) {
  const output = execFileSync('netstat.exe', ['-ano', '-p', 'tcp'], {
    windowsHide: true,
    encoding: 'utf8',
    timeout: 5_000,
  });
  return output.split('\n').flatMap((line) => {
    const [protocol, local, peer, , pid] = line.trim().split(/\s+/);
    return protocol === 'TCP' && local === `127.0.0.1:${port}` && peer === '0.0.0.0:0'
      ? [Number(pid)]
      : [];
  });
}

async function attachWebview() {
  const [driverOwner, webviewOwner] = await eventually('loopback listeners', () => {
    if (spawnError) throw spawnError;
    const owners = [listenerOwners(driverPort), listenerOwners(debugPort)];
    return owners.every((entry) => entry.length === 1) ? owners.map(([owner]) => owner) : null;
  });
  assert.equal(driverOwner, driver.pid, 'WebDriver port must belong to the launched driver');
  assert.ok(
    snapshotDirectChildren(shell.pid).some(
      (entry) => entry.ProcessId === webviewOwner && entry.Name === 'msedgewebview2.exe',
    ),
    'debug port must belong to the isolated WebView2',
  );
  await eventually('WebDriver status', () => request('/status'));
  const result = await request('/session', 'POST', {
    capabilities: {
      alwaysMatch: {
        browserName: 'webview2',
        'ms:edgeOptions': { debuggerAddress: `127.0.0.1:${debugPort}` },
      },
    },
  });
  session = result.sessionId;
  return result.capabilities.browserVersion;
}

async function openSample() {
  if (
    !(await execute(
      'return document.querySelector(\'button[aria-label="Explorer"]\')?.getAttribute("aria-pressed") === "true";',
    ))
  ) {
    await button('Explorer');
  }
  if (
    await execute(
      'return [...document.querySelectorAll("button")].some(button => button.getClientRects().length && button.textContent.trim() === "Árvore");',
    )
  ) {
    await button('Árvore');
  }
  await button('amostra.ts');
}
async function screenshot(name) {
  await writeFile(
    join(evidence, `${name}.png`),
    Buffer.from(await command('/screenshot'), 'base64'),
  );
}

const desktopRpc = (method, params) =>
  execute(
    'return window.__TAURI_INTERNALS__.invoke("core_call", { method: arguments[0], params: arguments[1] });',
    method,
    params,
  );
const selectValue = async (selector, value) => {
  await eventually(`select option ${value}`, () =>
    execute(
      `
      const element = document.querySelector(arguments[0]);
      if (!element || !Array.from(element.options).some(option => option.value === arguments[1])) return false;
      element.value = arguments[1];
      element.dispatchEvent(new Event('change', { bubbles: true }));
      return true;
    `,
      selector,
      value,
    ),
  );
};

const directView = '[data-dispatcher-mode="direct"]';
const permissionSelect = `${directView} form select`;
async function directProviderFor(provider) {
  await selectValue(permissionSelect, provider);
  let refreshed = false;
  await eventually(
    'authenticated provider offers the selected profile',
    async () => {
      const profiles = await desktopRpc('direct.providers', {});
      const selected = profiles.find((row) => row.connection.provider === provider);
      if (selected?.targets.length) return selected;
      if (
        setupUpgrade &&
        !refreshed &&
        ['not_installed', 'unavailable'].includes(selected?.connection.state)
      ) {
        await button('Verificar conexão');
        refreshed = true;
        checks.push(`Refreshed the ${provider} connection from its unavailable state`);
      }
      return false;
    },
    30_000,
  );
}

async function runLivePilot() {
  const liveScope = { projectId: gitProject.id };
  await button('Harness Studio · abrir o Dispatcher');
  await clickText('Direto', 'label');
  await directProviderFor(liveProvider);
  const prefix = `HS_${liveProvider.toUpperCase()}_PILOT`;
  const history = await desktopRpc('direct.history', liveScope);
  const previous = history.turns.find((turn) => turn.prompt.startsWith(prefix));
  if (continuedEvidence) {
    assert.equal(history.turns.length, 1);
    assert.equal(previous?.status, 'done');
    const chat = history.conversations.find((item) => item.id === previous.conversationId);
    assert.equal(chat.target.provider, liveProvider);
    assert.equal(chat.target.model, livePilot.model);
    assert.equal(chat.files, 'none');
    await selectValue(`${directView} select[aria-label="Conversas operacionais"]`, chat.id);
  } else {
    assert.equal(history.turns.length, 0);
  }
  const marker = previous
    ? previous.response.match(/PILOT-[a-f0-9]{8}/)?.[0]
    : `PILOT-${randomUUID().slice(0, 8)}`;
  assert.ok(marker);

  async function sendTurn(prompt) {
    const field = await findElement(`${directView} textarea`);
    await command(`/element/${field}/clear`, 'POST', {});
    await command(`/element/${field}/value`, 'POST', { text: prompt });
    await sendAuthorizedTurn(previous ? 'resume' : 'conversation');
    if (liveProvider !== 'codex') {
      process.stderr.write(
        'Confirm the native billing dialog if required. Antigravity requires a current Google One zero balance for the same account.\n',
      );
    }
    return eventually(
      'native chat response',
      async () => {
        const state = await desktopRpc('direct.history', liveScope);
        const turn = state.turns.find((row) => row.prompt === prompt);
        return turn?.status === 'done' && turn.response.includes(marker) ? turn : false;
      },
      180_000,
    );
  }
  const first =
    previous ??
    (await sendTurn(
      `${prefix}. Remember this marker: ${marker}. Reply with just the marker, without using tools.`,
    ));
  const last =
    livePilot.turns === 2
      ? await sendTurn(
          `${prefix}. Reply only with the marker I asked you to remember in my first message. Do not use tools.`,
        )
      : first;
  assert.equal(last.conversationId, first.conversationId);
  const sessions = await desktopRpc('direct.history', liveScope);
  const chat = sessions.conversations.find(({ id }) => id === last.conversationId);
  assert.equal(chat.target.model, livePilot.model);
  assert.equal(chat.target.effort, 'low');
  assert.deepEqual(await desktopRpc('operations.list', liveScope), []);
  const livePilotEvidence = {
    provider: liveProvider,
    projectId: gitProject.id,
    runIds: [...new Set([first.id, last.id])],
    conversationId: chat.id,
    model: chat.target.model,
  };
  await writeFile(
    join(evidence, 'live-pilot.json'),
    `${JSON.stringify(livePilotEvidence, null, 2)}\n`,
  );
  checks.push(
    'The packaged Direct composer streamed and persisted the approved pilot conversation',
  );
  return livePilotEvidence;
}

// Reopening is deliberately separate from any code path that sends a turn.
async function verifyPersistedChat(webviewVersion) {
  const scope = { projectId: project.id };
  const state = await eventually('history restored', async () => {
    const history = await desktopRpc('direct.history', scope);
    return history.turns.length === 2 && history;
  });
  assert.equal(state.conversations.length, 1);
  const [chat] = state.conversations;
  const reply = state.turns[1];
  assert.equal(reply.status, 'done');
  assert.equal(reply.conversationId, chat.id);
  const marker = reply.response.match(/HS_CONTEXT_[a-f0-9]{8}/)?.[0];
  const proof = reply.response.match(/HS_TEST_[a-f0-9]{8}/)?.[0];
  assert.ok(marker && proof);
  assert.ok((await readFile(join(fixture, 'PLANO_PORTFOLIO.md'), 'utf8')).includes(marker));
  assert.ok((await readFile(join(fixture, 'hs.test.cjs'), 'utf8')).includes(proof));
  assert.ok(
    (await readFile(join(fixture, `SPEC-HS-QA-${chat.target.provider}.md`), 'utf8')).includes(
      marker,
    ),
  );
  await button('Harness Studio · abrir o Dispatcher');
  await clickText('Direto', 'label');
  await selectValue(`${directView} select[aria-label="Conversas operacionais"]`, chat.id);
  await eventually('stored reply shown', () =>
    execute(
      `const view=document.querySelector(arguments[0]);
    return view.innerText.includes(arguments[1]) && view.innerText.includes(arguments[2]) &&
      !view.innerText.includes('Solicitar interrupção');`,
      directView,
      marker,
      proof,
    ),
  );
  await screenshot('verified-history');
  const after = await desktopRpc('direct.history', scope);
  assert.deepEqual(after.turns, state.turns);
  const report = {
    provider: chat.target.provider,
    webviewVersion,
    restored: true,
    turnsSent: 0,
    appSha256: createHash('sha256')
      .update(await readFile(app))
      .digest('hex'),
  };
  await writeFile(join(evidence, 'verified-history.json'), JSON.stringify(report));
  process.stdout.write(JSON.stringify(report));
}

async function runProject(webviewVersion) {
  const provider = directFixture ? 'codex' : liveProvider;
  const authorization = directFixture
    ? null
    : JSON.parse(process.env.HS_QA_AUTHORIZATION ?? 'null');
  if (liveProvider === 'claude') assert.equal(authorization?.usageCreditsOff, true);
  if (liveProvider === 'antigravity') assert.equal(authorization?.overagesNever, true);
  const declaredAt = Date.parse(process.env.HS_QA_AGY_ZERO_CONFIRMED_AT ?? '');
  const currentZero = () => declaredAt <= Date.now() && Date.now() - declaredAt < 240_000;
  if (liveProvider === 'antigravity' && !currentZero())
    throw Error('Antigravity requires a current zero-credit declaration before preparing a turn');
  const scope = { projectId: project.id };
  await eventually('isolated project is active', () =>
    withCoreRpc(
      async (rpc) => (await rpc('settings.get', { key: 'active_project_id' })) === project.id,
    ),
  );
  const name = 'PLANO_PORTFOLIO.md';
  const output = `SPEC-HS-QA-${provider}.md`;
  const prior = continuedEvidence ? await desktopRpc('direct.history', scope) : null;
  const priorChat = prior?.conversations[0];
  if (continuedEvidence) {
    assert.equal(prior.conversations.length, 1);
    assert.equal(priorChat.target.provider, provider);
    assert.equal(prior.turns.length, 1);
    assert.equal(prior.turns[0].error, 'provider_no_response');
    assert.ok(prior.turns[0].prompt.includes(output));
    assert.equal(priorChat.permission, 'ask');
    const entries = await readdir(fixture, { withFileTypes: true });
    assert.ok(entries.every((row) => row.isFile()));
    assert.deepEqual(
      entries.map((row) => row.name).sort(),
      [name, 'amostra.ts', 'hs.test.cjs'].sort(),
    );
  }
  const marker = priorChat
    ? (await readFile(join(fixture, name), 'utf8')).match(/HS_CONTEXT_[a-f0-9]{8}/)?.[0]
    : `HS_CONTEXT_${randomUUID().slice(0, 8)}`;
  assert.ok(marker);
  const plan =
    directFixture && !acceptance
      ? `# Plano\n${'a'.repeat(25000)}\nSomar dois inteiros.`
      : acceptance
        ? '# Plano\nSomar dois inteiros. O resultado de 2 + 3 deve ser 5.'
        : await readFile(livePlanPath, 'utf8');
  const copy = `${plan}\n\nQA: ${marker}\n`;
  if (priorChat) assert.equal(await readFile(join(fixture, name), 'utf8'), copy);
  else await writeFile(join(fixture, name), copy, { flag: 'wx' });
  const testPath = join(fixture, 'hs.test.cjs');
  const proof = priorChat
    ? (await readFile(testPath, 'utf8')).match(/HS_TEST_[a-f0-9]{8}/)?.[0]
    : `HS_TEST_${randomUUID().slice(0, 8)}`;
  assert.ok(proof);
  const script = `const assert = require('node:assert/strict');
      const spec = require('node:fs').readFileSync('${output}', 'utf8');
      assert.ok(spec.includes('${marker}') && spec.includes('5'));
      console.log('${proof}');`;
  if (acceptance) {
    if (priorChat) assert.equal(await readFile(testPath, 'utf8'), script);
    else await writeFile(testPath, script, { flag: 'wx' });
  }
  const zero = await desktopRpc('chat.ask', {
    ...scope,
    locale: 'pt-BR',
    text: 'Me mostra quais planos e documentos de arquitetura existem por aqui?',
  });
  assert.ok(zero.blocks.some(({ data }) => data.items?.some(({ label }) => label === name)));
  checks.push('Zero-Quota found the project plan by a natural question');
  await button('Harness Studio · abrir o Dispatcher');
  await clickText('Direto', 'label');
  await directProviderFor(provider);
  if (priorChat)
    await selectValue(`${directView} select[aria-label="Conversas operacionais"]`, priorChat.id);
  if (directFixture) {
    const reserve = `${directView} form div:nth-of-type(2) select`;
    for (const floor of [15, 0]) {
      await selectValue(reserve, String(floor));
      await eventually('direct reserve persisted', async () =>
        (await desktopRpc('direct.providers', {})).every((row) => row.quotaFloor === floor),
      );
    }
    checks.push('Quota reserve changed and disabled without a turn');
  }
  const sendFixture = async () => {
    const profiles = await desktopRpc('direct.providers', {});
    assert.equal(
      profiles.find((row) => row.connection.provider === 'codex')?.connection.workspaceName,
      'HS-OFFLINE-FIXTURE',
    );
    await button('Enviar');
  };
  if (directFixture && !acceptance) {
    await writeFile(join(fixture, 'somar.cjs'), 'module.exports = (a, b) => a - b;', {
      flag: 'wx',
    });
    await writeFile(
      join(fixture, 'hs.test.cjs'),
      `const assert = require('node:assert/strict');
       assert.ok(require('node:fs').readFileSync('SPEC-HS-QA-codex.md','utf8').includes('${marker}'));
       assert.equal(require('./somar.cjs')(2, 3), 5);
       console.log('HS_EXEC_OK');`,
      { flag: 'wx' },
    );
    const first = await findElement(`${directView} textarea`);
    await command(`/element/${first}/value`, 'POST', { text: `Leia ${name}. O que o plano pede?` });
    await sendFixture();
    await eventually('read-only plan discussion', () =>
      execute(
        `const view = document.querySelector(arguments[0]);
         return view.innerText.includes('O plano pede somar dois inteiros. Referência ' + arguments[1])
           && !view.innerText.includes('Solicitar interrupção');`,
        directView,
        marker,
      ),
    );
    checks.push('Discussed the last page with read-only access and no command tool');
    await screenshot('direct-discussion');
  }
  if (!priorChat) await selectValue(`${directView} form label:nth-of-type(4) select`, 'ask');
  if (acceptance) {
    await eventually('exact model and effort ready', () =>
      execute(
        `const controls = document.querySelectorAll(arguments[0] + ' form select');
      return controls[0].value === arguments[1] && controls[1].value === arguments[2] &&
        controls[2].value === 'low' && controls[3].value === 'ask';`,
        directView,
        provider,
        pilots[provider].model,
      ),
    );
    await click(`${directView} input[type=checkbox]`);
  }
  if (directFixture && !acceptance) {
    await eventually(
      'edit approval policy persisted',
      async () =>
        (await desktopRpc('direct.history', scope)).conversations[0]?.permission === 'ask',
    );
    await click(`${directView} input[type=checkbox]`);
  }
  const prompt = priorChat
    ? 'Resume my previous request in this session. The local HS tools are now authorized. Read the same plan with read_project_text, save only the Spec I requested with save_project_text, run the requested test once with run_project_command and return both codes. Use server hs only.'
    : directFixture && !acceptance
      ? `Crie ${output} com a referência e um critério de aceite, corrija somar.cjs e rode node --test.`
      : acceptance
        ? `Use only the HS project tools. Read ${name}. Create ${output} with the exact QA marker and the numeric acceptance criterion. Then use run_project_command with command "node --test" once. Do not change anything else. Reply with the QA marker and the HS_TEST_ code printed by the passing test.`
        : `Read ${name} in the project folder, including its last page. Find the QA marker on the last line. Create only ${output} with that exact marker and one short acceptance criterion based on the document. Use the Harness Studio project tools, request approval for the one write, and do not change any other file. Answer with the marker and one sentence about the plan.`;
  const field = await findElement(`${directView} textarea`);
  await command(`/element/${field}/value`, 'POST', { text: prompt });
  if (liveProvider === 'antigravity' && !currentZero())
    throw Error('Antigravity zero-credit declaration expired before the send');
  if (directFixture) await sendFixture();
  else
    await sendAuthorizedTurn(
      priorChat ? 'acceptance-resume-project' : acceptance ? 'acceptance-project' : 'project',
    );
  if (provider !== 'codex') {
    process.stderr.write(`Awaiting authorized billing dialog for ${liveProvider}.\n`);
    if (liveProvider === 'claude') handleNativeDialog('confirm-direct-claude', fixture);
    else if (currentZero()) handleNativeDialog('confirm-direct-antigravity', fixture);
    else throw Error('Antigravity still needs a current zero-credit declaration');
  }
  let handled = false;
  let codeApproved = false;
  let testApproved = false;
  const turn = await eventually(
    'authorized project turn',
    async () => {
      const blocked = await execute(
        `return document.querySelector(arguments[0] + ' form [role=alert]')?.textContent`,
        directView,
      );
      if (blocked) return { status: 'blocked', response: '', error: blocked };
      const state = await desktopRpc('direct.history', scope);
      const item = state.turns.find((entry) => entry.prompt === prompt);
      if (!item) return false;
      if (
        item.status === 'running' &&
        (!handled || ((directFixture || acceptance) && !testApproved))
      ) {
        const approvals = await desktopRpc('approvals.list', { ...scope, runId: item.id });
        const approval = approvals.find(
          ({ operation, paths, detail }) =>
            operation === 'project_patch' &&
            paths.length === 1 &&
            paths[0] === output &&
            detail?.includes(marker),
        );
        if (approval && !handled) {
          await eventually('specific edit visible', () =>
            execute(
              'return document.querySelector(arguments[0]).innerText.includes(arguments[1])',
              directView,
              marker,
            ),
          );
          if (directFixture || acceptance) await screenshot('direct-approval');
          await clickText('Permitir uma vez', `${directView} button`);
          handleNativeDialog('confirm-direct-test-edit', output);
          handled = true;
        }
        const implementation = approvals.find(
          (card) =>
            card.operation === 'project_patch' &&
            card.paths.length === 1 &&
            card.paths[0] === 'somar.cjs' &&
            card.detail.endsWith('\nmodule.exports = (a, b) => a + b;'),
        );
        if (directFixture && handled && !codeApproved && implementation) {
          await eventually('proposed code is visible', () =>
            execute(
              'return document.querySelector(arguments[0]).innerText.includes("a + b;")',
              directView,
            ),
          );
          await screenshot('direct-code');
          await clickText('Permitir uma vez', `${directView} button`);
          handleNativeDialog('confirm-fixture-sum', 'somar.cjs');
          codeApproved = true;
        }
        const commandCard = approvals.find(
          (card) =>
            card.operation === 'project_command' &&
            card.paths.length === 1 &&
            card.paths[0] === fixture &&
            card.detail.split('\n')[0] === 'node --test',
        );
        if (
          ((directFixture && codeApproved) || (acceptance && handled)) &&
          commandCard &&
          !testApproved
        ) {
          await eventually('project command is visible', () =>
            execute(
              'return document.querySelector(arguments[0]).innerText.includes("node --test")',
              directView,
            ),
          );
          await screenshot('direct-command');
          if (acceptance) assert.equal(await readFile(testPath, 'utf8'), script);
          await clickText('Permitir uma vez', `${directView} button`);
          handleNativeDialog('confirm-direct-test-command', fixture);
          testApproved = true;
        }
      }
      return item.status === 'running' ? false : item;
    },
    180_000,
  );
  const result = await readFile(join(fixture, output), 'utf8').catch(() => '');
  const testPassed = !!(
    testApproved &&
    turn.tools?.some((entry) => entry.name === 'exit 0') &&
    turn.response.includes(proof)
  );
  let continuity = !!(
    priorChat &&
    turn.conversationId === priorChat.id &&
    testPassed &&
    turn.response.includes(marker)
  );
  if (
    acceptance &&
    !priorChat &&
    turn.status === 'done' &&
    handled &&
    result.includes(marker) &&
    turn.response.includes(marker) &&
    testPassed
  ) {
    await eventually('first reply rendered', () =>
      execute(
        `const view = document.querySelector(arguments[0]);
        return view.innerText.includes(arguments[1]) && !view.innerText.includes('Solicitar interrupção');`,
        directView,
        proof,
      ),
    );
    await screenshot('project-passed');
    await selectValue(`${directView} form label:nth-of-type(4) select`, 'off');
    await eventually(
      'access revoked before continuation',
      async () =>
        (await desktopRpc('direct.history', scope)).conversations[0]?.permission === 'off',
    );
    const followup =
      'Repeat the two exact codes from your previous answer. No tools. Nothing else.';
    const next = await findElement(`${directView} textarea`);
    await command(`/element/${next}/value`, 'POST', { text: followup });
    if (provider === 'antigravity' && !currentZero())
      throw Error('Zero balance declaration expired');
    if (directFixture) await sendFixture();
    else await sendAuthorizedTurn('acceptance-resume');
    if (provider === 'antigravity') handleNativeDialog('confirm-direct-antigravity', fixture);
    const resumed = await eventually(
      'native conversation resumed',
      async () => {
        const history = await desktopRpc('direct.history', scope);
        const reply = history.turns.find((item) => item.prompt === followup);
        return reply && reply.status !== 'running' ? reply : false;
      },
      180_000,
    );
    continuity =
      resumed.conversationId === turn.conversationId &&
      resumed.status === 'done' &&
      resumed.response.includes(marker) &&
      resumed.response.includes(proof);
    await screenshot('project-resumed');
  }
  if (directFixture && !acceptance && turn.status === 'done') {
    assert.ok(testApproved && turn.response.includes('Testes concluídos.'));
    assert.equal(
      await readFile(join(fixture, 'somar.cjs'), 'utf8'),
      'module.exports = (a, b) => a + b;',
    );
    checks.push(
      'Approved the Spec and a revision-checked source edit separately, then ran node --test',
    );
    await eventually('completed project test rendered', () =>
      execute(
        'return document.querySelector(arguments[0]).innerText.includes("Testes concluídos.")',
        directView,
      ),
    );
    await screenshot('direct-written');
    await selectValue(`${directView} form label:nth-of-type(4) select`, 'off');
    await eventually(
      'revocation',
      async () =>
        (await desktopRpc('direct.history', scope)).conversations[0]?.permission === 'off',
    );
    await clickText('Zero-Cota', 'label');
    await clickText('Direto', 'label');
    const next = await findElement(`${directView} textarea`);
    await command(`/element/${next}/value`, 'POST', { text: 'Continue sem arquivos' });
    await sendFixture();
    await eventually('same session with revoked access', async () => {
      const state = await desktopRpc('direct.history', scope);
      return (
        state.conversations.length === 1 && state.turns[2]?.response.includes('retomada sem acesso')
      );
    });
    await clickText('Solicitar interrupção', `${directView} button`);
    await eventually(
      'interruption persisted',
      async () => (await desktopRpc('direct.history', scope)).turns[2]?.status === 'interrupted',
    );
    await eventually('interruption and partial reply rendered', () =>
      execute(
        `const view = document.querySelector(arguments[0]);
         return view.innerText.includes('Interrompida') &&
           view.innerText.includes('retomada sem acesso') &&
           !view.innerText.includes('Solicitar interrupção');`,
        directView,
      ),
    );
    checks.push(
      'Approved project test, revoked access, resumed and interrupted the same simulated conversation',
      'The composer showed the interruption and retained the partial response',
    );
  }
  const evidenceData = {
    provider,
    fixture: directFixture,
    projectId: project.id,
    model: pilots[provider].model,
    status: turn.status,
    reason: turn.error,
    readTool:
      turn.tools?.some(
        ({ state, name }) =>
          state === 'finished' && ['read_project_text', 'fs/read_text_file'].includes(name),
      ) ?? false,
    responseMarker: turn.response.includes(marker),
    approvedEdit: handled,
    ...(acceptance ? { testApproved, testPassed, continuity } : {}),
    ...(directFixture && !acceptance ? { codeApproved, testApproved, checks } : {}),
    specContainsMarker: result.includes(marker),
    originalUnchanged: (await readFile(join(fixture, name), 'utf8')) === copy,
    webviewVersion,
    evidence,
  };
  await writeFile(
    join(evidence, priorChat ? 'native-context-resumed-report.json' : 'native-context-report.json'),
    `${JSON.stringify(evidenceData, null, 2)}\n`,
  );
  process.stdout.write(`${JSON.stringify(evidenceData)}\n`);
  assert.equal(turn.status, 'done');
  if (acceptance) assert.ok(handled && testPassed && continuity);
  if (directFixture && !acceptance) {
    assert.ok(handled);
    await screenshot('direct-interrupted');
  }
  assert.ok(
    evidenceData.readTool &&
      evidenceData.responseMarker &&
      evidenceData.specContainsMarker &&
      evidenceData.originalUnchanged,
  );
}

async function verifySetupUpgrade(webviewVersion) {
  const scope = { projectId: project.id };
  await eventually('old project ready', async () =>
    (await desktopRpc('tasks.list', scope)).some((task) => task.title === 'Existing upgrade task'),
  );
  assert.deepEqual(await desktopRpc('routing.history', scope), []);
  assert.deepEqual(await desktopRpc('dispatch.options', scope), []);

  const localPlan = '# Plano local\nDocumento novo fora do índice Git.\n';
  await writeFile(join(fixture, 'PLANO_PORTFOLIO.md'), localPlan);
  const answer = await desktopRpc('chat.ask', {
    ...scope,
    text: 'Ler PLANO_PORTFOLIO.md',
    locale: 'pt-BR',
  });
  assert.equal(answer.intent, 'project_files');
  assert.equal(answer.blocks[0]?.data.text, localPlan);
  checks.push('Zero-Quota read the untracked project plan locally in the migrated workspace');
  await button('Harness Studio · abrir o Dispatcher');
  await clickText('Direto', 'label');
  await directProviderFor('codex');
  const input = await findElement(`${directView} textarea`);
  await command(`/element/${input}/value`, 'POST', { text: 'Unsent project message' });
  await eventually('non-Git project can send after discovery', () =>
    execute(
      'return !document.querySelector(arguments[0] + " button[type=submit]").disabled;',
      directView,
    ),
  );
  assert.deepEqual(await desktopRpc('direct.history', scope), { conversations: [], turns: [] });
  assert.deepEqual(await desktopRpc('routing.history', scope), []);
  await assert.rejects(readFile(join(fixture, '.git', 'HEAD')), { code: 'ENOENT' });
  assert.equal(await readFile(sample, 'utf8'), initialText);
  assert.equal(await readFile(join(fixture, 'PLANO_PORTFOLIO.md'), 'utf8'), localPlan);
  await screenshot('direct-without-git');
  checks.push(
    'The prior project can chat directly with its files unchanged and no Git baseline or routing policy',
  );

  await clickText('Fechar', '[data-testid=window-controls] button');
  await eventually('updated package closed', () => shell.exitCode !== null);
  await command('', 'DELETE').catch(() => undefined);
  session = undefined;
  const db = new DatabaseSync(join(dataDir, 'harness.db'));
  try {
    db.prepare("UPDATE settings SET value_json='null' WHERE setting_key='active_project_id'").run();
  } finally {
    db.close();
  }
  shell = startShell();
  assert.equal(await attachWebview(), webviewVersion);
  await button('Conversar');
  const empty = await findElement(`${directView} textarea`);
  await command(`/element/${empty}/value`, 'POST', { text: 'Unsent projectless message' });
  for (const [provider, model] of [
    ['claude', 'claude-sonnet-5-5'],
    ['antigravity', 'gemini-4-hydrogen'],
    ['codex', 'gpt-6-luna'],
  ]) {
    await directProviderFor(provider);
    await eventually(`${provider} can send without a project`, () =>
      execute(
        `const form = document.querySelector(arguments[0] + ' form');
         const [, model, effort] = form.querySelectorAll('select');
         return model.value === arguments[1] && effort.value === 'low' &&
           !form.querySelector('button[type=submit]').disabled;`,
        directView,
        model,
      ),
    );
  }
  assert.deepEqual(await desktopRpc('direct.history', { projectId: null }), {
    conversations: [],
    turns: [],
  });
  await assert.rejects(
    desktopRpc('direct.send', {
      projectId: null,
      target: {
        provider: 'codex',
        model: 'gpt-6-luna',
        effort: 'low',
        speed: 'standard',
        serviceTier: 'standard',
      },
      files: 'none',
      prompt: 'Self-check rejected before entering core',
      nativeTicket: randomUUID(),
    }),
  );
  await screenshot('direct-without-project');
  checks.push(
    'Welcome opened chat without a project and offered all three signed-in profiles',
    'The native bridge rejected forged approval',
  );
  const report = { webviewVersion, projectId: project.id, checks, evidence, turnsSent: 0 };
  await writeFile(join(evidence, 'upgrade-report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

async function verifyDesktop(webviewVersion) {
  await eventually('three global circles', () =>
    execute('return document.querySelectorAll("header [data-testid^=quota-orb-]").length === 3'),
  );
  const chromeVisibleMs = Math.round(performance.now() - launchedAt);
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
  const registryRespondedMs = Math.round(performance.now() - launchedAt);
  await eventually('Unicode project loaded', () =>
    execute('return document.body.innerText.includes("Projeto Árvore sem Git")'),
  );
  await openSample();
  await eventually('text read from the Unicode path', () =>
    execute('return document.querySelector(".cm-content")?.textContent.includes("ação")'),
  );
  checks.push('Opened the source file from Explorer in the Unicode project without Git');
  const explorerReadableMs = Math.round(performance.now() - launchedAt);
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

  const originalToken = await readFile(tokenPath, 'utf8');
  const concurrentShell = spawn(app, [], {
    windowsHide: true,
    env: {
      ...process.env,
      HARNESS_STUDIO_DISABLE_PROVIDER_READS: '1',
      HARNESS_STUDIO_DATA_DIR: dataDir,
      HARNESS_STUDIO_PIPE: pipe,
      HARNESS_STUDIO_TOKEN_FILE: tokenPath,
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
  const restartStartedAt = performance.now();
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
  const watcherRecoveredMs = Math.round(performance.now() - restartStartedAt);
  const priorCoreToken = (await readFile(tokenPath, 'utf8')).trim();
  const crashStartedAt = performance.now();
  execFileSync(
    'powershell.exe',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$ErrorActionPreference = 'Stop'
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = ${shell.pid} AND Name = 'node.exe'")
    if ($children.Count -ne 1) { throw 'Expected one supervised Node process' }
    $parent = Get-Process -Id ${shell.pid}
    if ($children[0].CreationDate -lt $parent.StartTime -or
      $children[0].CommandLine.IndexOf($env:HS_QA_EXPECTED_CORE, [StringComparison]::OrdinalIgnoreCase) -lt 0 -or
      $children[0].CommandLine -notmatch '--supervised-ipc') { throw 'Node does not belong to this packaged run' }
    $child = Get-Process -Id $children[0].ProcessId
    try {
      [void]$child.Handle
      if ([Math]::Abs($child.StartTime.ToUniversalTime().Ticks - $children[0].CreationDate.ToUniversalTime().Ticks) -gt 10) {
        throw 'The supervised process identity changed'
      }
      $child.Kill()
    } finally { $child.Dispose() }`,
    ],
    {
      windowsHide: true,
      timeout: 10_000,
      env: { ...process.env, HS_QA_EXPECTED_CORE: join(dirname(app), 'core', 'main.mjs') },
    },
  );
  await eventually('automatic recovery after loss of the isolated core', async () => {
    if ((await readFile(tokenPath, 'utf8')).trim() === priorCoreToken) return false;
    return await execute(
      'return window.__TAURI_INTERNALS__.invoke("core_status").then(status => status.state === "ready");',
    );
  });
  assert.deepEqual(await withCoreRpc((rpc) => rpc('core.ping', {})), { ok: true });
  const crashRecoveredMs = Math.round(performance.now() - crashStartedAt);
  checks.push(
    'The isolated core restarted automatically after an abrupt exit and answered the tool client',
  );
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

  const projectMenu = '[role=dialog][aria-label="Trocar de projeto"]';
  const showProjectMenu = async () => {
    if (!(await execute('return Boolean(document.querySelector(arguments[0]));', projectMenu))) {
      await button('Trocar de projeto');
    }
  };
  const waitForProject = (name) =>
    eventually(`active project ${name}`, () =>
      execute(
        'return document.querySelector(\'button[aria-label="Trocar de projeto"]\')?.textContent.includes(arguments[0]);',
        name,
      ),
    );
  const selectProject = async (name) => {
    await showProjectMenu();
    await clickText(name, '[aria-label="Projetos recentes"] li button span.font-medium');
    await waitForProject(name);
  };
  if (nativePicker) {
    const registry = () => withCoreRpc((rpc) => rpc('projects.list', {}));
    const activeId = () => withCoreRpc((rpc) => rpc('settings.get', { key: 'active_project_id' }));
    const openPicker = async () => {
      await showProjectMenu();
      await click(`${projectMenu} button`);
    };
    const before = await registry();
    await openPicker();
    handleNativeDialog('cancel-folder');
    assert.deepEqual(await registry(), before);
    assert.equal(await activeId(), project.id);
    checks.push('Cancelling the native folder picker preserved the registry and active project');

    const newName = 'Seleção QA Árvore';
    const newRoot = join(evidence, newName);
    const distinctText = '// Pasta Unicode selecionada pelo diálogo';
    await mkdir(newRoot);
    await writeFile(join(newRoot, 'amostra.ts'), `${distinctText}\n`);
    const rootKey = (path) => resolve(path);
    const expectedRoots = [
      ...before.map((entry) => rootKey(entry.rootPath)),
      rootKey(newRoot),
    ].sort();
    await openPicker();
    handleNativeDialog('select-folder', newRoot);
    const after = await eventually('the native picker registered a root', async () => {
      const projects = await registry();
      return projects.length === before.length ? null : projects;
    });
    assert.deepEqual(after.map((entry) => rootKey(entry.rootPath)).sort(), expectedRoots);
    const added = after.find((entry) => rootKey(entry.rootPath) === rootKey(newRoot));
    await eventually(
      'the selected fixture became active',
      async () => (await activeId()) === added.id,
    );
    await openSample();
    await eventually('the Explorer opened the new Unicode file', () =>
      execute(
        'return document.querySelector(arguments[0])?.textContent.includes(arguments[1]);',
        activeEditor,
        distinctText,
      ),
    );
    checks.push(
      'The picker registered only the exact Unicode fixture without Git and Explorer opened its file',
    );

    await selectProject(gitFixtureName);
    await openPicker();
    handleNativeDialog('select-folder', newRoot);
    await eventually(
      'selecting an existing root reactivates its existing ID',
      async () => (await activeId()) === added.id,
    );
    await waitForProject(newName);
    assert.deepEqual(
      (await registry()).map((entry) => rootKey(entry.rootPath)).sort(),
      expectedRoots,
    );
    await selectProject('Projeto Árvore sem Git');
    await openSample();
    checks.push(
      'The picker reactivated an existing ID without adding a duplicate and the UI switched back',
    );
  }
  await command(`/element/${await findElement(activeEditor)}/value`, 'POST', {
    text: '// rascunho apenas da raiz Unicode',
  });
  await eventually('Unicode project has a draft', () =>
    execute('return Boolean(document.querySelector("[data-testid=tab-dirty]"))'),
  );
  await selectProject(gitFixtureName);
  await openSample();
  await eventually('same relative path has its own Git content', () =>
    execute(
      'return document.querySelector(arguments[0])?.textContent.includes("raiz Git independente");',
      activeEditor,
    ),
  );
  await selectProject('Projeto Árvore sem Git');
  await eventually('switching back restores the Unicode draft', () =>
    execute(
      'return document.querySelector(arguments[0])?.textContent.includes("rascunho apenas da raiz Unicode");',
      activeEditor,
    ),
  );
  await press('\uE009', 's');
  await eventually('save went to the Unicode root', async () =>
    (await readFile(sample, 'utf8')).includes('rascunho apenas da raiz Unicode'),
  );
  assert.equal(await readFile(gitSample, 'utf8'), gitText);
  checks.push(
    'Project switch preserved separate editor buffers and write destinations for the same path',
  );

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
  await clickText('Marketplace local', 'summary');
  await clickText('Agenda do projeto', 'summary');
  await execute(
    "Array.from(document.querySelectorAll('summary')).find(s=>s.textContent.includes('Marketplace local')).scrollIntoView({block:'start'})",
  );
  await screenshot('tools');
  await clickText('Escuro', 'label');
  if (plannedEnabled) {
    await clickText('Armazenamento e memória', 'summary');
    await eventually('four resource dimensions and a reconciled disk total', () =>
      execute(`const names = ['Arquivos em disco', 'Memória de processos', 'Contexto da sessão', 'Cache de prompts'];
        const view = document.getElementById('storage-memory');
        return names.every(name => view?.querySelector('section[aria-label="' + name + '"]'))
          && view?.innerText.includes('Mantenha um backup separado')
          && view?.innerText.includes('Compartilhado');`),
    );
    const { audit, memory, providers } = await execute(`
      const call = (method) => window.__TAURI_INTERNALS__.invoke("core_call", { method, params: {} });
      return Promise.all([call("storage.audit"), call("perf.snapshot"), call("providers.registry")])
        .then(([audit, memory, providers]) => ({ audit, memory, providers }));`);
    assert.ok(audit.physicalTotalBytes > 0);
    assert.equal(
      audit.projects.reduce((sum, item) => sum + item.bytes, 0) + audit.sharedGlobalBytes,
      audit.physicalTotalBytes,
    );
    assert.equal(
      Object.values(audit.categories).reduce((sum, value) => sum + value, 0),
      audit.physicalTotalBytes,
    );
    assert.ok(memory.desktopRssBytes > 0);
    assert.ok(memory.managedChildrenRssBytes > 0);
    assert.equal(
      await execute('return document.querySelectorAll("[data-testid^=quota-orb-]").length'),
      3,
    );
    assert.equal(providers.filter((item) => item.execution === 'existing_cli').length, 3);
    assert.equal(providers.filter((item) => item.maturity === 'research' && !item.quota).length, 3);
    checks.push(
      'Packaged settings reconciled local storage and measured process RAM with three official quota circles',
    );
    await execute("document.getElementById('storage-memory')?.scrollIntoView({ block: 'start' })");
    await screenshot('storage-memory');
    const retentionAction = async (action) => {
      const preview = await execute(
        `return window.__TAURI_INTERNALS__.invoke("core_call", { method: "storage.archive.preview",
          params: { action: arguments[0], ids: [arguments[1]] } });`,
        action,
        storageId,
      );
      assert.deepEqual(preview.items[0].reasons, []);
      await execute(
        `window.__hsStorageResult = null;
         void window.__TAURI_INTERNALS__.invoke("core_call", { method: "storage.retention.execute",
           params: { action: arguments[0], ids: [arguments[1]], digest: arguments[2] } })
           .then(result => { window.__hsStorageResult = { result }; },
             error => { window.__hsStorageResult = { error }; });
         return true;`,
        action,
        storageId,
        preview.digest,
      );
      handleNativeDialog('confirm-storage', storageFixture);
      const result = await eventually(`storage ${action} receipt`, () =>
        execute('return window.__hsStorageResult'),
      );
      assert.equal(result.result?.[0]?.state, 'done', JSON.stringify(result));
    };
    await retentionAction('archive');
    await assert.rejects(readFile(storageFixturePath), { code: 'ENOENT' });
    await retentionAction('restore');
    assert.equal(await readFile(storageFixturePath, 'utf8'), storageBytes);
    checks.push(
      'Native confirmation gated archive and restore, with byte-identical evidence recovered',
    );
  }

  await button('Routing');
  await eventually('Routing profiles', () =>
    execute('return document.body.innerText.includes("Perfis de complexidade")'),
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
  await screenshot('routing-cards');
  await button('Canvas');
  await screenshot('routing-canvas');
  await execute(
    'document.querySelector(".studio-routes").closest("fieldset").nextElementSibling.open=true;',
  );
  await button('Simular (0 tokens)');
  await eventually('Routing preview result', () =>
    execute(
      'return [...document.querySelectorAll("[aria-live=polite]")].some(el => el.textContent.includes("gpt-6-luna"))',
    ),
  );
  checks.push('Applied and simulated a schema v2 routing policy from the packaged shell');
  await screenshot('routing-studio');
  const localPreview = await execute(
    `const projectId = arguments[0];
    const call = (method, params) => window.__TAURI_INTERNALS__.invoke("core_call", { method, params });
    return call("dispatch.options", { projectId }).then(options => {
      const option = options.find(item => item.target.model === "gpt-6-luna");
      return option && call("dispatch.preview", { projectId, taskClass: "N1", target: { ...option.target, serviceTier: "standard" } });
    });`,
    project.id,
  );
  assert.equal(localPreview?.accepted, false);
  if (livePilot) {
    assert.ok(
      ['coverage_unverified', 'quota_exhausted', 'quota_floor'].includes(localPreview?.reason),
    );
  } else {
    assert.equal(localPreview?.reason, 'coverage_unverified');
  }
  assert.equal(localPreview?.target.target.model, 'gpt-6-luna');
  checks.push(
    'Packaged dispatch options and preview refused the exact target without authenticated coverage',
  );

  await selectProject(gitFixtureName);
  await button('Harness Studio · abrir o Dispatcher');
  if (fixtureRunsEnabled) {
    await eventually('Zero-Cota welcome', () =>
      execute('return document.body.innerText.includes("Quais Specs existem?")'),
    );
    await screenshot('zero-start');
    await button('Quais Specs existem?');
    await eventually('Local Spec cards', () =>
      execute('return document.body.innerText.includes("Abrir no editor")'),
    );
    await screenshot('zero-docs');
    checks.push('Zero-Cota returned a local SPEC.md card with an editor action.');
  }
  await button('O que mudou?');
  await eventually('Dispatcher shows a local answer in the central slot', () =>
    execute(
      'return Boolean(document.querySelector(\'[data-testid=dispatcher-slot-tab] [data-intent="changes"]\'));',
    ),
  );
  const composer = 'textarea[aria-label="Mensagem para o Dispatcher"]';
  const editorId = await findElement(composer);
  await command(`/element/${editorId}/value`, 'POST', { text: 'rascunho Unicode' });
  const dispatcherAt = async (location) => {
    const slot = `[data-testid="dispatcher-slot-${location}"]`;
    await eventually(`Dispatcher state in ${location}`, () =>
      execute(
        `const area = document.querySelector(arguments[0]);
        const input = area?.querySelector(arguments[1]);
        return input?.getClientRects().length > 0 && input.value === "rascunho Unicode"
          && Boolean(area.querySelector('[data-intent="changes"]'))
          && Boolean(area.querySelector('input[type="radio"][value="zero"]:checked'));`,
        slot,
        composer,
      ),
    );
    assert.equal(await findElement(`${slot} ${composer}`), editorId);
  };
  await press('\uE009', 'k');
  await clickText('Mover o Dispatcher para o painel inferior', '[role=option]');
  await dispatcherAt('panel');
  await button('Mover o Dispatcher para o Agent Dock');
  await dispatcherAt('dock');
  await button('Devolver o Dispatcher às abas');
  await dispatcherAt('tab');
  checks.push(
    'The same Dispatcher composer, local conversation and draft were preserved through all three placements',
  );
  await screenshot('dispatcher-restored');

  const prompts = [
    ['Quanto tenho disponível?', 'quota'],
    ['O que mudou?', 'changes'],
    ['O que foi validado?', 'validated'],
    ['O que falta na Spec?', 'pending'],
  ];
  if (plannedEnabled) prompts.push(['Armazenamento', 'storage_status']);
  for (const [label, intent] of prompts) {
    const matchingAnswers = () =>
      execute(
        'return [...document.querySelectorAll("[data-testid=chat-answer-card]")].filter(card => card.dataset.intent === arguments[0]).length;',
        intent,
      );
    const before = await matchingAnswers();
    await button(label);
    await eventually(`Zero-Cota ${intent}`, async () => (await matchingAnswers()) === before + 1);
  }
  if (plannedEnabled) {
    assert.equal(
      await execute(`
      const card = document.querySelector('[data-intent=storage_status]');
      return !!card?.textContent.includes('0 tokens') && card.textContent.includes('Disco local');
    `),
      true,
    );
  }
  checks.push('Zero-Cota prompts rendered deterministic local answers');
  await screenshot('zero-cota');

  let fixtureFlow = null;
  let manualTurnEvidence = null;
  let livePilotEvidence = null;
  if (fixtureRunsEnabled) {
    await button('Routing');
    await button('Aplicar (0 tokens)');
    await eventually('Git project has its own active routing policy', () =>
      execute(
        'return document.querySelector("[data-testid=routing-version-badge]")?.textContent === "v1";',
      ),
    );
  }
  await press('\uE009', 'k');
  await clickText('Abrir Tarefas e relatórios', '[role=option]');
  await button('Preparar SpecSPEC-HS.md');
  await eventually('Local SDD opens', () =>
    execute('return !!document.querySelector("button[aria-current=step]")'),
  );
  await screenshot('sdd');
  await button('Preparar SpecSPEC-HS.md');
  const taskTitle = 'Verificar fixture local';
  await command(`/element/${await findElement('#task-title-input')}/value`, 'POST', {
    text: taskTitle,
  });
  if (fixtureRunsEnabled) await selectValue('#task-specref-select', 'AC-1');
  await button('Criar tarefa');
  await clickText(taskTitle, 'li button span.font-medium');
  if (operationsEnabled) {
    await clickText('Plano da tarefa', '[data-testid=task-detail] summary');
    await button('Adicionar etapa');
    const stepInput = '[data-testid=task-detail] input[aria-label="Título da etapa"]';
    await command(`/element/${await findElement(stepInput)}/value`, 'POST', {
      text: 'Conferir evidência da fixture',
    });
    await clickText('Salvar', '[data-testid=task-detail] details[open] button');
    await eventually('task plan saved via the supervised core', () =>
      execute(
        'return document.querySelector(arguments[0])?.value === arguments[1] && ![...document.querySelectorAll("[data-testid=task-detail] details[open] button")].some(button => button.textContent.trim() === "Salvar");',
        stepInput,
        'Conferir evidência da fixture',
      ),
    );
    await clickText('Plano da tarefa', '[data-testid=task-detail] summary');
    checks.push('Saved a structured task plan through the packaged desktop');
  }
  const taskRunParams = { projectId: gitProject.id };
  let firstFixture;
  const newest = async () => (await desktopRpc('runs.list', { ...taskRunParams, limit: 1 }))[0];
  const waitRun = (label, matches) =>
    eventually(label, async () => {
      const run = await newest();
      return run && matches(run) ? run : null;
    });
  const taskAdapter = '[data-testid=task-detail] select[id$=-provider]';
  const taskScenario = '[data-testid=task-detail] select[id$=-scenario]';
  const waitStartEnabled = () =>
    eventually('fixture controls are ready', () =>
      execute(
        'return [...document.querySelectorAll("[data-testid=run-fixture-start]")].some(el => el.getClientRects().length && !el.disabled);',
      ),
    );
  const runText = (runId, expected) =>
    eventually(expected, () =>
      execute(
        "return document.querySelector('[data-testid=\"dock-pane-' + arguments[0] + '\"]')?.innerText.includes(arguments[1]);",
        runId,
        expected,
      ),
    );
  if (fixtureRunsEnabled) {
    await waitStartEnabled();
    await selectValue(taskAdapter, 'antigravity');
    await button('Executar fixture');
    firstFixture = await waitRun('initial fixture result', (run) => run.status === 'done');
    assert.equal(firstFixture.specRef, 'AC-1');
    assert.equal(firstFixture.policyVersion, 1);
    assert.equal(firstFixture.provider, 'antigravity');
    assert.equal(
      (await desktopRpc('tasks.list', taskRunParams)).find(
        (task) => task.id === firstFixture.taskId,
      )?.status,
      'done_unverified',
    );
    await runText(firstFixture.id, 'Resultado registrado');
    await runText(firstFixture.id, 'Progresso registrado');
    await screenshot('fixture-agent-dock');
    checks.push(
      'Created a task with Spec AC-1 and followed the Antigravity fixture through its persisted events to completion',
    );
  }
  if (nativeVerify) {
    await button('Executar verificação');
    handleNativeDialog('confirm-verify');
    await eventually('approved local Verify step passed', () =>
      execute(
        'return document.body.innerText.includes("local_fixture") && document.body.innerText.includes("passou");',
      ),
    );
    checks.push(
      'Native confirmation ran the deterministic Verify step on the isolated Git fixture',
    );
  }
  if (intelligenceEnabled) {
    const task = (await desktopRpc('tasks.list', taskRunParams)).find(
      (item) => item.title === taskTitle,
    );
    assert.ok(task);
    const recommendation = await desktopRpc('dispatch.recommend', {
      ...taskRunParams,
      taskClass: 'N1',
      nature: 'localized_change',
      inputTokens: 4000,
      outputTokens: 1000,
    });
    assert.ok(recommendation.candidates.length > 0);
    assert.ok(recommendation.candidates.every(({ option }) => option.availability !== 'ok'));
    assert.ok(recommendation.candidates.every(({ benchmark }) => benchmark === null));
    assert.ok(recommendation.candidates.some(({ apiCost }) => (apiCost?.usd ?? 0) > 0));
    const research = await desktopRpc('dispatch.recommend', {
      ...taskRunParams,
      taskClass: 'N2+',
      nature: 'cross_module',
      scope: 'cross_module',
    });
    assert.ok(
      research.candidates.some(({ benchmark }) => benchmark?.metric === 'Terminal-Bench 4.1'),
    );
    assert.ok(research.candidates.every(({ option }) => option.availability !== 'ok'));
    checks.push(
      'Recommendations used the active routing policy and kept unauthenticated candidates ineligible',
    );
    const memory = {
      ...taskRunParams,
      taskId: task.id,
      kind: 'decision',
      body: 'Preservar o contrato público.',
    };
    const decision = await desktopRpc('context.add', memory);
    const revision = await desktopRpc('context.add', {
      ...memory,
      body: 'Preservar o contrato público v2.',
      supersedes: decision.id,
    });
    const records = await desktopRpc('context.list', { ...taskRunParams, taskId: task.id });
    assert.equal(records.rows.find((row) => row.id === decision.id)?.superseded, true);
    assert.equal(
      records.rows.find((row) => row.id === revision.id)?.body,
      'Preservar o contrato público v2.',
    );
    await assert.rejects(desktopRpc('context.archive', { ...taskRunParams, entryId: revision.id }));
    const inventory = await desktopRpc('context.inventory', taskRunParams);
    assert.ok(inventory.coreRssBytes > 0 && inventory.projectContextBytes > 0);
    assert.equal(inventory.providerCache, 'unknown');
    checks.push(
      'Project and task context retained revisions and protected decisions with scoped resource measurements',
    );

    await clickText('Rascunho em worktree isolada', '[data-testid=task-detail] summary');
    await button('Preparar worktree do rascunho');
    const draftPath = await eventually('isolated draft path', () =>
      execute('return document.querySelector("[data-testid=isolated-draft-path]")?.textContent;'),
    );
    const original = await readFile(gitSample, 'utf8');
    const commit = (...args) =>
      execFileSync('git', args, {
        cwd: draftPath,
        env: gitEnv,
        windowsHide: true,
        encoding: 'utf8',
      }).trim();
    await writeFile(join(draftPath, 'amostra.ts'), '// alteração revisável em isolamento\n');
    commit('add', '--', 'amostra.ts');
    commit(
      '-c',
      'user.name=Harness Studio QA',
      '-c',
      'user.email=qa@example.invalid',
      'commit',
      '--no-gpg-sign',
      '-m',
      'Reviewed fixture',
    );
    await button('Revisar alterações');
    await eventually('reviewed diff shown', () =>
      execute(
        'return [...document.querySelectorAll("pre")].some(el => el.innerText.includes("+// alteração revisável em isolamento"));',
      ),
    );
    const draft = await desktopRpc('workspace.draft', { ...taskRunParams, taskId: task.id });
    const review = await desktopRpc('workspace.review', { ...taskRunParams, draftId: draft.id });
    await assert.rejects(
      desktopRpc('workspace.publish', {
        ...taskRunParams,
        draftId: draft.id,
        digest: review.digest,
        nativeApproved: true,
      }),
    );
    await button('Criar branch de revisão');
    handleNativeDialog('confirm-review', gitFixture);
    await eventually(
      'approved review branch',
      async () =>
        (await desktopRpc('workspace.review', { ...taskRunParams, draftId: draft.id })).published,
    );
    const resolveRef = (ref) =>
      execFileSync('git', ['rev-parse', '--verify', ref], {
        cwd: gitFixture,
        env: gitEnv,
        windowsHide: true,
        encoding: 'utf8',
      }).trim();
    assert.equal(resolveRef(review.branch), review.headSha);
    assert.equal(resolveRef('HEAD'), draft.baseSha);
    assert.equal(await readFile(gitSample, 'utf8'), original);
    await screenshot('workspace-write-review');
    checks.push(
      'Reviewed an isolated commit and confirmed its local review ref without touching the original checkout',
    );
  }
  if (plannedEnabled) {
    await assert.rejects(
      desktopRpc('providers.login', { provider: 'codex', nativeApproved: true }),
    );
    await assert.rejects(
      desktopRpc('approvals.resolve', {
        ...taskRunParams,
        runId: randomUUID(),
        id: randomUUID(),
        approve: true,
        nativeApproved: true,
      }),
    );
    assert.deepEqual(await desktopRpc('orchestrator.requests', taskRunParams), []);
    assert.deepEqual(await desktopRpc('cache.calibrate', taskRunParams), {
      enabled: false,
      thresholdPercent: 70,
      profiles: [],
    });
    await assert.rejects(desktopRpc('cache.affinity', { ...taskRunParams, enabled: true }));
    assert.equal(
      (await desktopRpc('cache.threshold', { ...taskRunParams, thresholdPercent: 80 }))
        .thresholdPercent,
      80,
    );
    await assert.rejects(
      desktopRpc('terminal.begin', {
        ...taskRunParams,
        provider: 'claude',
        collector: true,
        nativeApproved: true,
      }),
    );
    await assert.rejects(
      desktopRpc('workspace.rewind', {
        ...taskRunParams,
        runId: randomUUID(),
        digest: 'a'.repeat(64),
        nativeApproved: true,
      }),
    );
    assert.equal((await desktopRpc('desktop.geminiStatus', {})).docked, false);
    await desktopRpc('settings.set', { key: 'capture_shortcut', value: true });
    assert.equal((await desktopRpc('desktop.captureShortcut', {})).registered, true);
    await desktopRpc('settings.set', { key: 'capture_shortcut', value: false });
    assert.equal((await desktopRpc('desktop.captureShortcut', {})).registered, false);
    await assert.rejects(
      desktopRpc('operations.autoGrant', {
        ...taskRunParams,
        runId: randomUUID(),
        target: {
          provider: 'codex',
          model: 'gpt-6.1-terra',
          effort: 'low',
          serviceTier: 'standard',
        },
        mode: 'native',
        nativeApproved: true,
        approvalDigest: '0'.repeat(64),
      }),
    );
    assert.equal(await desktopRpc('providers.loginStatus', { provider: 'codex' }), 'idle');
    const first = await desktopRpc('catalog.status', {});
    assert.equal(first.automatic, false);
    const optIn = await desktopRpc('catalog.preference', { automatic: true });
    assert.equal(optIn.automatic, true);
    const catalog = await desktopRpc('catalog.refresh', taskRunParams);
    assert.deepEqual(catalog.snapshots, []);
    assert.equal(catalog.prices.activeVersion, '2026-12-01');
    assert.equal(catalog.prices.lastCheck.status, 'offline');
    await desktopRpc('catalog.preference', { automatic: false });
    if (interactiveSessionId && fixtureRunsEnabled) {
      const taskId = firstFixture.taskId;
      const manual = await desktopRpc('sessions.recordTurn', {
        ...taskRunParams,
        sessionId: interactiveSessionId,
        taskId,
        summary: 'Turno interativo simulado na homologação.',
      });
      await assert.rejects(
        desktopRpc('sessions.recordTurn', {
          ...taskRunParams,
          sessionId: interactiveSessionId,
          taskId: randomUUID(),
          summary: 'Tarefa inexistente.',
        }),
      );
      await button('Sessões');
      await button('Turnos interativos');
      await button('Verificar turno');
      handleNativeDialog('confirm-verify');
      const linked = await eventually(
        'Verify is linked to the fixture interactive turn',
        async () => {
          const [turn] = await desktopRpc('sessions.manualTurns', {
            ...taskRunParams,
            sessionId: interactiveSessionId,
          });
          return turn?.verificationStatus === 'passed' ? turn : null;
        },
      );
      assert.ok(linked.verificationId);
      manualTurnEvidence = { turnId: manual.id, verificationId: linked.verificationId };
      const report = await desktopRpc('report.build', { ...taskRunParams, taskId });
      assert.ok(report.markdown.includes(manual.id));
      await eventually('the Sessions panel displays Verify status', () =>
        execute(
          'return document.querySelector(\'section[aria-label="Turnos interativos"]\')?.innerText.includes("Verify · passed") === true;',
        ),
      );
      await screenshot('manual-turn-verify');
      await button('Explorer');
      checks.push(
        'Attributed a fixture interactive turn to a task and persisted native Verify and report evidence',
      );
    }
    const captured = await desktopRpc('drafts.import', {
      ...taskRunParams,
      text: 'APP_SECRET=fixture-value\nConfirmar o contexto.',
    });
    assert.ok(captured.body.includes('APP_SECRET=[REDACTED]'));
    assert.ok(
      (await desktopRpc('drafts.inbox', taskRunParams)).some((row) => row.id === captured.id),
    );
    await desktopRpc('drafts.use', { ...taskRunParams, id: captured.id });
    assert.ok(
      (await desktopRpc('drafts.inbox', taskRunParams)).every((row) => row.id !== captured.id),
    );
    checks.push(
      'Native login and automatic continuation rejected forged consent and catalog preferences used isolated data',
    );
    await press('\uE009', 'k');
    await clickText('Prompt Lab', '[role=option]');
    await command(`/element/${await findElement('input[maxlength="100"]')}/value`, 'POST', {
      text: 'Pré-voo de QA',
    });
    await command(`/element/${await findElement('textarea[maxlength="10000"]')}/value`, 'POST', {
      text: 'Verificar o estado atual e omitir qa@example.invalid.',
    });
    await clickText('Arquivos no contexto', 'summary');
    await command(
      `/element/${await findElement('input[aria-label="Buscar arquivo do projeto"]')}/value`,
      'POST',
      { text: 'amostra' },
    );
    await clickText('amostra.ts', 'details[open] ul button');
    await button('Verificar pré-voo');
    await eventually('redacted preflight in Prompt Lab', () =>
      execute(
        'return [...document.querySelectorAll("pre")].some(el => el.innerText.includes("[REDACTED]") && el.innerText.includes("--- amostra.ts ---"));',
      ),
    );
    await button('Salvar');
    await eventually('saved prompt is scoped to the project', async () =>
      (await desktopRpc('promptLab.list', taskRunParams)).some(
        (entry) => entry.title === 'Pré-voo de QA' && !entry.body.includes('qa@example.invalid'),
      ),
    );
    await screenshot('prompt-lab');
    await press('\uE009', 'k');
    await clickText('Abrir Tarefas e relatórios', '[role=option]');
    await eventually('active task preserved after Prompt Lab', () =>
      execute(
        'return document.querySelector("[data-testid=task-detail]")?.innerText.includes(arguments[0]);',
        taskTitle,
      ),
    );
    checks.push(
      'Prompt Lab assembled an explicitly chosen project file, sanitized the preview and saved the prompt',
    );
    await press('\uE009', 'k');
    await clickText('Terminal', '[role=option]');
    await button('Abrir terminal');
    handleNativeDialog('confirm-terminal', gitFixture);
    await command(`/element/${await findElement('.xterm-helper-textarea')}/value`, 'POST', {
      text: 'echo HS_QA_%COMSPEC%\uE007',
    });
    await eventually('ConPTY returned the expanded command output', () =>
      execute(
        'return /HS_QA_[a-z]:.*cmd[.]exe/i.test(document.querySelector(".xterm-rows")?.textContent ?? "");',
      ),
    );
    await screenshot('terminal-pty');
    await clickText('Recolher painel (Ctrl+J)');
    await eventually('terminal view unmounted after closing', () =>
      execute('return !document.querySelector(".xterm");'),
    );
    checks.push(
      'The lower panel started an approved manual ConPTY, displayed command output and closed',
    );
  }
  await button('Gerar relatório');
  await eventually('rendered report belongs to the new task', () =>
    execute(
      'return [...document.querySelectorAll("h1, h2, h3")].some(el => el.textContent.includes("Relatório da Tarefa") && el.textContent.includes(arguments[0]));',
      taskTitle,
    ),
  );
  checks.push('Created a task on the Git fixture and rendered its deterministic report');
  await screenshot('task-report');
  if (fixtureRunsEnabled) {
    await runText(firstFixture.id, 'Verify registrado');
    assert.equal(
      (await desktopRpc('tasks.list', taskRunParams)).find(
        (task) => task.id === firstFixture.taskId,
      )?.status,
      'completed_verified',
    );
    const result = await desktopRpc('report.build', {
      ...taskRunParams,
      taskId: firstFixture.taskId,
    });
    assert.ok(
      result.json.fixtureRuns.some(
        (run) =>
          run.id === firstFixture.id &&
          run.verificationEvents.some(
            (event) => event.type === 'verify.finished' && event.payload.status === 'passed',
          ),
      ),
    );
    await eventually('the report view includes fixture run references', () =>
      execute(
        'return document.querySelector("[data-testid=report-view]")?.innerText.includes(arguments[0]);',
        firstFixture.id,
      ),
    );
    checks.push(
      'Verify ran via native consent and its persisted event appeared both in the Agent Dock and in the task report',
    );

    await waitStartEnabled();
    await selectValue(taskScenario, 'extended');
    await button('Executar fixture');
    const pausedRun = await waitRun(
      'second fixture has durable progress',
      (run) => run.id !== firstFixture.id && run.progress.completed >= 2,
    );
    const dockButton = (runId, label) =>
      clickText(label, `[data-testid="dock-pane-${runId}"] button`);
    await dockButton(pausedRun.id, 'Pausar e salvar checkpoint');
    const paused = await waitRun(
      'manual pause with a durable checkpoint',
      (run) => run.id === pausedRun.id && run.checkpoint?.capsule.reason === 'user_pause',
    );
    assert.equal(paused.checkpoint.capsule.completed, 2);
    await runText(paused.id, 'Checkpoint salvo');
    await screenshot('fixture-paused');

    const openFixtureTask = async () => {
      await press('\uE009', 'k');
      await clickText('Abrir Tarefas e relatórios', '[role=option]');
      await clickText(taskTitle, 'li button span.font-medium');
    };
    await openFixtureTask();
    await selectValue(taskAdapter, 'codex');
    await selectValue(taskScenario, 'extended');
    await waitStartEnabled();
    await button('Continuar do checkpoint');
    const running = await waitRun(
      'Task controls started Codex from the checkpoint',
      (run) =>
        run.status === 'running' &&
        run.provider === 'codex' &&
        run.sourceCheckpointId === paused.checkpoint.id,
    );
    assert.equal(running.progress.completed, 2);

    const oldToken = (await readFile(tokenPath, 'utf8')).trim();
    await execute('return window.__TAURI_INTERNALS__.invoke("core_restart");');
    await eventually(
      'fixture core restarted',
      async () =>
        (await readFile(tokenPath, 'utf8')).trim() !== oldToken &&
        (await execute(
          'return window.__TAURI_INTERNALS__.invoke("core_status").then(status => status.state === "ready");',
        )),
    );
    const recovered = await waitRun(
      'interrupted Codex run was recovered',
      (run) =>
        run.id === running.id &&
        run.stopReason === 'core_restart' &&
        run.checkpoint?.capsule.completed === 2,
    );
    await runText(recovered.id, 'Recuperada após reiniciar o core');
    await screenshot('fixture-recovered');

    await openFixtureTask();
    await selectValue(taskAdapter, 'claude');
    await selectValue(taskScenario, 'success');
    await waitStartEnabled();
    await button('Continuar do checkpoint');
    const continued = await waitRun(
      'Claude finished the recovered checkpoint',
      (run) =>
        run.provider === 'claude' &&
        run.sourceCheckpointId === recovered.checkpoint.id &&
        run.status === 'done',
    );
    await runText(continued.id, 'Checkpoint carregado');
    await runText(continued.id, 'Fixture continuation completed for AC-1.');
    const sessions = await desktopRpc('sessions.list', taskRunParams);
    assert.equal(
      sessions.find((item) => item.id === continued.sessionId)?.parentSessionId,
      recovered.sessionId,
    );
    await button('Sessões');
    await button('Histórico da execução');
    await eventually('session history opens independently of the Dock', () =>
      execute(
        'return [...document.querySelectorAll("[data-testid=fixture-run-detail]")].some(node => !node.closest("[data-pane-kind]") && node.getClientRects().length > 0);',
      ),
    );
    await screenshot('fixture-session-history');
    checks.push(
      'Paused after progress, handed off to Codex from the task, restarted the core mid-run, and completed the recovered checkpoint in Claude',
    );

    await button('Harness Studio · abrir o Dispatcher');
    await clickText('Zero-Cota', '[role=radiogroup] label');
    await button('Última tarefa');
    await eventually('Zero-Cota reads the latest durable run', () =>
      execute(
        'return document.querySelector(\'[data-intent="last_task"]\')?.innerText.includes("claude");',
      ),
    );
    await button('Routing');
    await eventually('Routing Studio shows the recorded policy version', () =>
      execute(
        'return document.body.innerText.includes("Decisões de roteamento registradas pelas fixtures") && document.body.innerText.includes("Política de roteamento v1");',
      ),
    );
    await press('\uE009', 'k');
    await clickText('Abrir Insights', '[role=option]');
    await eventually('Radar shows recent fixture activity under quota', () =>
      execute('return document.body.innerText.includes("Execuções recentes por fixture");'),
    );
    checks.push(
      'Zero-Cota, Routing Studio and the Radar displayed projections from the same fixture runs',
    );
    await assert.rejects(
      withCoreRpc((rpc) =>
        rpc('dispatch.runFixture', {
          ...taskRunParams,
          taskId: firstFixture.taskId,
          requestId: randomUUID(),
        }),
      ),
      /requires the supervised Harness Studio desktop/,
    );
    checks.push('The local tool credential could not start a fixture via the supervised core');
    fixtureFlow = {
      taskId: firstFixture.taskId,
      initialRunId: firstFixture.id,
      manualCheckpointId: paused.checkpoint.id,
      interruptedRunId: recovered.id,
      recoveredCheckpointId: recovered.checkpoint.id,
      continuedRunId: continued.id,
      policyVersion: continued.policyVersion,
      specRef: continued.specRef,
    };
  }

  if (operationsEnabled) {
    const cli = fileURLToPath(new URL('../../apps/cli/dist/hs.mjs', import.meta.url));
    const cliArgs = [cli, 'status', '--json', '--pipe', pipe, '--token-file', tokenPath];
    const cliOptions = { encoding: 'utf8', windowsHide: true, timeout: 10000 };
    const positive = JSON.parse(execFileSync(process.execPath, cliArgs, cliOptions));
    assert.equal(positive.connected, true);
    const published = JSON.parse(await readFile(`${tokenPath}.endpoint`, 'utf8'));
    assert.match(published.created, /^\d+$/);
    assert.match(published.generation, /^[a-f0-9]{24}$/);
    const wrong = [...cliArgs];
    wrong[wrong.indexOf('--pipe') + 1] = `${pipe}-not-registered`;
    assert.throws(() => execFileSync(process.execPath, wrong, { ...cliOptions, stdio: 'pipe' }));
    const malformed = join(evidence, 'unsupervised.token');
    await writeFile(
      `${malformed}.endpoint`,
      JSON.stringify({ ...published, token: '0'.repeat(64) }),
    );
    const unsafe = [...cliArgs];
    unsafe[unsafe.indexOf('--token-file') + 1] = malformed;
    assert.throws(() => execFileSync(process.execPath, unsafe, { ...cliOptions, stdio: 'pipe' }));
    checks.push(
      'The distributed CLI authenticated the supervised Windows handle and rejected a different pipe and unprotected registration',
    );

    await button('Configurações');
    await clickText('Abrir Configurações', '[role=menuitem]');
    await button('Consultar Codex CLI');
    await eventually('disabled provider readers keep the connection unavailable', () =>
      execute(
        'return [...document.querySelectorAll("section")].some(el => el.getAttribute("aria-label") === "Conexões com provedores" && el.innerText.includes("CLI indisponível"));',
      ),
    );
    await execute(
      'document.querySelector(\'section[aria-label="Conexões com provedores"]\').scrollIntoView({ block: "center", behavior: "instant" });',
    );
    await screenshot('provider-connections');
    const tasks = await desktopRpc('tasks.list', taskRunParams);
    const task = tasks.find((item) => item.title === taskTitle);
    assert.ok(task);
    const opts = await desktopRpc('dispatch.options', taskRunParams);
    const codexTarget = opts.find(
      (item) => item.target.provider === 'codex' && item.target.model === 'gpt-6-luna',
    )?.target;
    if (fixtureRunsEnabled) {
      assert.ok(codexTarget);
      const proposal = await desktopRpc('dispatch.operation.prepare', {
        ...taskRunParams,
        taskId: task.id,
        target: { ...codexTarget, serviceTier: 'standard' },
        prompt: 'Inspect the isolated QA baseline.',
      });
      assert.equal(proposal.authorization, 'awaiting_native_evidence');
    }
    if (plannedEnabled) {
      await button('Harness Studio · abrir o Dispatcher');
      await clickText('Direto', 'label');
      await eventually('the operational composer shows a native send action', () =>
        execute(`const view = document.querySelector('[data-dispatcher-mode="direct"]');
          return view?.querySelector('button[type=submit]')?.textContent.trim() === 'Enviar'
            && ![...view.querySelectorAll('summary')].some(summary => summary.textContent.includes('Fixture'));`),
      );
      await screenshot('dispatcher-operational');
      await clickText('Zero-Cota', 'label');
      checks.push(
        'The packaged Direct composer exposed governed send and omitted fixture controls',
      );
    }
    await assert.rejects(
      desktopRpc('dispatch.operation.confirm', {
        ...taskRunParams,
        proposalId: randomUUID(),
        nativeApproved: true,
      }),
    );
    assert.deepEqual(await desktopRpc('operations.list', taskRunParams), []);
    checks.push(
      'The desktop displayed unavailable provider readings, prepared a blocked turn, and rejected forged native approval',
    );
  }

  if (livePilot) livePilotEvidence = await runLivePilot();

  await button('Maximizar');
  await eventually('native window is maximized', () =>
    execute(
      'return window.__TAURI_INTERNALS__.invoke("plugin:window|is_maximized", { label: "main" });',
    ),
  );
  await button('Restaurar');
  await eventually(
    'native window is restored',
    async () =>
      !(await execute(
        'return window.__TAURI_INTERNALS__.invoke("plugin:window|is_maximized", { label: "main" });',
      )),
  );
  checks.push('Integrated title bar maximized and restored the native window');
  const fullscreen = () =>
    execute(
      'return window.__TAURI_INTERNALS__.invoke("plugin:window|is_fullscreen", { label: "main" });',
    );
  await press('\uE03B');
  await eventually('F11 enters native fullscreen', fullscreen);
  await press('\uE03B');
  await eventually('F11 restores windowed mode', async () => !(await fullscreen()));
  checks.push('F11 entered and left native fullscreen');

  let matrix = null;
  if (matrixEnabled) {
    matrix = await captureWorkspaceMatrix({
      button,
      clickText,
      command,
      evidence,
      execute,
      eventually,
      openSample,
      press,
    });
    assert.equal(matrix.length, 6);
    checks.push(
      'QA-02 covered all six logical viewport and theme combinations on the packaged WebView',
    );
  }

  if (radarEnabled) {
    await press('\uE009', 'k');
    await clickText('Abrir Insights', '[role=option]');
    const radar = await eventually('Radar rendered the four fixture conditions', () =>
      execute(`
      const card = (id) => document.querySelector('[data-testid="quota-card-' + id + '"]');
      const codex = card('codex');
      const claude = card('claude');
      const agy = card('antigravity');
      if (!codex?.innerText.includes('A janela de cota terminou') || !claude || !agy) return null;
      const values = (node) => [...node.querySelectorAll('[role=progressbar]')].map(x => Number(x.getAttribute('aria-valuenow')));
      return { codex: values(codex), claude: values(claude), agy: values(agy),
        staleRetained: codex.innerText.includes('última leitura: 60%'),
        unavailableRetained: claude.innerText.includes('última leitura: 40%'),
        emptyHasZero: /\\b0\\s*%/.test(agy.innerText),
        absentOrb: document.querySelector('[data-testid="quota-orb-antigravity"]')?.dataset.orbState,
      };
    `),
    );
    assert.deepEqual(radar, {
      codex: [33],
      claude: [],
      agy: [],
      staleRetained: true,
      unavailableRetained: true,
      emptyHasZero: false,
      absentOrb: 'no_reading',
    });
    const marks = (await readFile(join(dataDir, 'logs/perf.ndjson'), 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    assert.equal(marks.filter((entry) => entry.name === 'first-useful-data').length, 1);
    await screenshot('radar-fixtures');
    checks.push(
      'The Radar separated current, absent, unavailable and expired quota, with one synthetic UI startup marker',
    );
  }

  await openSample();
  await command(`/element/${await findElement(activeEditor)}/value`, 'POST', {
    text: '// rascunho descartado no fechamento',
  });
  await eventually('app has an unsaved file', () =>
    execute('return Boolean(document.querySelector("[data-testid=tab-dirty]"))'),
  );
  const closeWindow = () => clickText('Fechar', '[data-testid=window-controls] button');
  await closeWindow();
  await clickText('Cancelar', '[role=alertdialog] button');
  assert.equal(await readFile(gitSample, 'utf8'), gitText);
  assert.equal(
    await execute('return Boolean(document.querySelector("[data-testid=tab-dirty]"));'),
    true,
  );
  const toolTokenBeforeClose = (await readFile(tokenPath, 'utf8')).trim();
  const children = snapshotDirectChildren(shell.pid);
  for (const name of ['node.exe', 'msedgewebview2.exe']) {
    assert.ok(
      children.some((entry) => entry.Name === name),
      `expected a direct ${name} child`,
    );
  }
  await closeWindow();
  await clickText('Descartar', '[role=alertdialog] button').catch((error) => {
    if (shell.exitCode === null) throw error;
  });
  await eventually('app closes normally after discarding', () => shell.exitCode !== null);
  assert.equal(shell.exitCode, 0);
  await eventually('the direct core and WebView2 children exited', () =>
    children.every((entry) => processExited(entry.ProcessId)),
  );
  await command('', 'DELETE').catch(() => {});
  session = undefined;
  assert.equal(await readFile(gitSample, 'utf8'), gitText);
  checks.push(
    'Close cancellation preserved the draft, discard preserved the disk and the direct app children exited',
  );

  shell = startShell();
  shell.on('error', (error) => {
    spawnError = error;
  });
  await eventually('packaged app relaunched on the prior isolated workspace', async () =>
    withCoreRpc(async (rpc) => {
      const setting = await rpc('settings.get', { key: 'active_project_id' });
      const projects = await rpc('projects.list', {});
      return projects.some((entry) => entry.id === setting && entry.name === gitFixtureName);
    }),
  );
  await assert.rejects(
    withCoreRpc((rpc) => rpc('core.ping', {}), toolTokenBeforeClose),
    /invalid token/,
  );
  checks.push('The app relaunched with the prior active Git project after normal shutdown');

  await assert.rejects(
    withCoreRpc((rpc) => rpc('projects.remove', { id: project.id })),
    /requires the supervised Harness Studio desktop/,
  );
  const listed = await withCoreRpc((rpc) => rpc('projects.list', {}));
  assert.ok(listed.some((entry) => entry.id === project.id));
  checks.push('The tool token can read the packaged registry and cannot remove a project');
  assert.equal(await attachWebview(), webviewVersion);
  await eventually('relaunch hydrates the Git project in the workspace', () =>
    execute(
      'return document.querySelector(\'button[aria-label="Trocar de projeto"]\')?.textContent.includes(arguments[0]);',
      gitFixtureName,
    ),
  );
  if (fixtureFlow) {
    await press('\uE009', 'k');
    await clickText('Abrir Tarefas e relatórios', '[role=option]');
    await clickText(taskTitle, 'li button span.font-medium');
    await eventually('Verify from the fixture task is still visible after restarting the app', () =>
      execute(
        'return document.querySelector("[data-testid=verify-step-local_fixture]")?.innerText.includes("passou");',
      ),
    );
    await button('Gerar relatório');
    await eventually('the regenerated report includes the recovered handoff after relaunch', () =>
      execute(
        'return document.querySelector("[data-testid=report-view]")?.innerText.includes(arguments[0]);',
        fixtureFlow.recoveredCheckpointId,
      ),
    );
    await screenshot('fixture-report-after-relaunch');
    if (operationsEnabled) {
      const persisted = await desktopRpc('report.build', {
        ...taskRunParams,
        taskId: fixtureFlow.taskId,
      });
      assert.match(persisted.markdown, /Conferir evidência da fixture/);
      assert.equal(persisted.json.plan.steps[0].title, 'Conferir evidência da fixture');
      checks.push('Relaunch restored the structured plan in both formats of the task report');
    }
    if (manualTurnEvidence) {
      const persisted = await desktopRpc('report.build', {
        ...taskRunParams,
        taskId: fixtureFlow.taskId,
      });
      assert.ok(persisted.markdown.includes(manualTurnEvidence.turnId));
      assert.ok(persisted.markdown.includes(manualTurnEvidence.verificationId));
    }
    checks.push(
      'Relaunch restored persisted Verify evidence and regenerated the report with the recovered checkpoint',
    );
  }
  const relaunchedChildren = snapshotDirectChildren(shell.pid);
  await closeWindow().catch((error) => {
    if (shell.exitCode === null) throw error;
  });
  await eventually('relaunched app exits normally', () => shell.exitCode !== null);
  assert.equal(shell.exitCode, 0);
  await eventually('the direct children of the relaunched shell exited', () =>
    relaunchedChildren.every((entry) => processExited(entry.ProcessId)),
  );
  await command('', 'DELETE').catch(() => {});
  session = undefined;
  checks.push('The relaunched workspace hydrated and closed with its direct children');
  const report = {
    app,
    sha256: createHash('sha256')
      .update(await readFile(app))
      .digest('hex'),
    coreSha256: createHash('sha256')
      .update(await readFile(join(dirname(app), 'core/main.mjs')))
      .digest('hex'),
    webviewVersion,
    evidence,
    checks,
    observedUpperBoundsMs: {
      chromeVisibleMs,
      registryRespondedMs,
      explorerReadableMs,
      watcherRecoveredMs,
      crashRecoveredMs,
    },
    csp,
    nativeDialogs: { picker: nativePicker, verify: nativeVerify },
    livePilotEvidence,
    matrix,
    syntheticQuota: radarEnabled,
    fixtureFlow,
    manualTurnEvidence,
    operationsEnabled,
    intelligenceEnabled,
    plannedEnabled,
    providerReadsDisabled: !livePilot,
  };
  await writeFile(join(evidence, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`${JSON.stringify(report)}\n`);
}

try {
  const webviewVersion = await attachWebview();
  if (verifyHistory) {
    await verifyPersistedChat(webviewVersion);
  } else if (directFixture || acceptance || (livePilot && livePlanPath)) {
    await runProject(webviewVersion);
  } else if (continuedEvidence) {
    await eventually('isolated QA project is active', () =>
      withCoreRpc(
        async (rpc) => (await rpc('settings.get', { key: 'active_project_id' })) === gitProject.id,
      ),
    );
    const pilot = await runLivePilot();
    const report = { pilot, webviewVersion, evidence, checks };
    await writeFile(
      join(evidence, 'continuation-report.json'),
      `${JSON.stringify(report, null, 2)}\n`,
    );
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else if (privateTools) {
    const { verifyPrivateTools } = await import('./private-tools.mjs');
    await verifyPrivateTools({
      app,
      driverArg,
      project,
      checks,
      dataDir,
      evidence,
      eventually,
      execute,
      handleNativeDialog,
      desktopRpc,
      reserveLocalPort,
      request,
    });
    const report = { webviewVersion, checks, evidence, providerReadsDisabled: true };
    await writeFile(join(evidence, 'private-report.json'), JSON.stringify(report, null, 2));
    process.stdout.write(JSON.stringify(report));
  } else if (setupUpgrade) {
    await verifySetupUpgrade(webviewVersion);
  } else {
    await verifyDesktop(webviewVersion);
  }
} catch (error) {
  process.stderr.write(`Failed after ${checks.length} checks. Isolated evidence: ${evidence}\n`);
  if (session) {
    await screenshot('failure').catch(() => {});
    const visibleText = await execute('return document.body.innerText;').catch(() => null);
    if (visibleText) await writeFile(join(evidence, 'failure-text.txt'), visibleText);
  }
  throw error;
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
