import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash, X509Certificate } from 'node:crypto';
import { readFile, unlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join, resolve } from 'node:path';

export async function verifyPrivateTools({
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
}) {
  await eventually('offline desktop', () => desktopRpc('projects.list', {}));
  const cert = join(dataDir, 'mobile-cert.pem');
  const key = join(dataDir, 'mobile-key.pem');
  const port = await reserveLocalPort();
  const mobileDriver = spawn(resolve(driverArg), [`--port=${port}`], {
    windowsHide: true,
    stdio: 'ignore',
  });
  let session;
  const call = (path, method, body) => request(`/session/${session}${path}`, method, body, port);
  const client = (script, ...args) => call('/execute/sync', 'POST', { script, args });
  try {
    execFileSync(
      'C:/Program Files/Git/usr/bin/openssl.exe',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-days',
        '1',
        '-subj',
        '/CN=127.0.0.1',
        '-addext',
        'subjectAltName=IP:127.0.0.1',
        '-out',
        cert,
        '-keyout',
        key,
      ],
      { cwd: dataDir, windowsHide: true, stdio: 'ignore' },
    );
    const spki = new X509Certificate(await readFile(cert)).publicKey.export({
      format: 'der',
      type: 'spki',
    });
    const pin = createHash('sha256').update(spki).digest('base64');
    await execute(
      `window.__qa=window.__TAURI_INTERNALS__.invoke("core_call",{method:"companion.start",params:{projectId:arguments[0]}});return true`,
      project.id,
    );
    handleNativeDialog('confirm-mobile-fixture', cert);
    const { url, token } = await execute('return window.__qa');
    assert.equal(new URL(url).hostname, '127.0.0.1');
    checks.push('Native approval started the packaged companion on loopback.');
    const attached = await request(
      '/session',
      'POST',
      {
        capabilities: {
          alwaysMatch: {
            browserName: 'MicrosoftEdge',
            'ms:edgeOptions': {
              args: [
                '--headless=new',
                '--disable-background-networking',
                '--no-first-run',
                `--ignore-certificate-errors-spki-list=${pin}`,
              ],
            },
          },
        },
      },
      port,
    );
    session = attached.sessionId;
    await call('/ms/cdp/execute', 'POST', {
      cmd: 'Emulation.setDeviceMetricsOverride',
      params: { width: 390, height: 844, deviceScaleFactor: 1, mobile: true },
    });
    await call('/url', 'POST', { url });
    await client(
      'document.getElementById("key").value=arguments[0];document.getElementById("connect").click()',
      token,
    );
    await eventually('paired mobile', () =>
      client('return !document.querySelector("main").hidden'),
    );
    await client(
      'document.querySelector("#question").value="Qual foi a última tarefa?";document.querySelector("#ask").click()',
    );
    await eventually('mobile answer', () =>
      client('return document.querySelector("#log p")?.innerText.length>0'),
    );
    await client(
      'document.querySelector("#question").value="Preparar a revisão da Spec";document.querySelector("#draft").click()',
    );
    await eventually('desktop draft', async () =>
      (await desktopRpc('drafts.inbox', { projectId: project.id })).some(
        (row) => row.body === 'Preparar a revisão da Spec',
      ),
    );
    assert.equal(await client('return document.documentElement.scrollWidth<=390'), true);
    await writeFile(join(evidence, 'mobile.png'), Buffer.from(await call('/screenshot'), 'base64'));
    await desktopRpc('companion.stop', {});
    assert.equal(
      await client("return fetch('/api',{method:'POST'}).then(()=>false,()=>true)"),
      true,
    );
    checks.push(
      '390px private web client paired, queried Zero-Cota, delivered a desktop draft and lost access on stop.',
    );
  } finally {
    if (session) await call('', 'DELETE').catch(() => {});
    mobileDriver.kill();
    await unlink(cert).catch(() => {});
    await unlink(key).catch(() => {});
  }
  let loaded = false;
  const server = createServer((req, res) => {
    if (req.url === '/studio') loaded = true;
    res.writeHead(200, { 'Content-Type': 'text/html', Connection: 'close' }).end('<h1>Studio</h1>');
  });
  try {
    await new Promise((resolve, reject) =>
      server.listen(0, '127.0.0.1', resolve).once('error', reject),
    );
    const url = `http://127.0.0.1:${server.address().port}/studio`;
    const open = (link) =>
      execute(
        "return window.__TAURI_INTERNALS__.invoke('preview_open',{url:arguments[0]}).then(()=>true,()=>false)",
        link,
      );
    assert.equal(await open('file:///local'), false);
    assert.equal(await open(url), true);
    await eventually('packaged app preview', () => loaded);
    checks.push('Preview refused a file URL and opened an ephemeral local HTTP application.');
  } finally {
    server.close();
    server.closeAllConnections();
  }
}
