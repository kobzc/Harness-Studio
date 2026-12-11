import { createInterface } from 'node:readline';

// ACP launches a per-session stdio server. Relay only to the turn's loopback capability.
const url = process.argv[2];
if (!url || !/^http:\/\/127\.0\.0\.1:[1-9]\d{0,4}\/[a-f0-9]{64}\/mcp$/.test(url)) {
  process.exitCode = 1;
} else {
  const lines = createInterface({ input: process.stdin, crlfDelay: Infinity });
  for await (const line of lines) {
    if (Buffer.byteLength(line) > 32768) break;
    try {
      const response = await fetch(url, {
        method: 'POST',
        body: line,
        headers: { 'content-type': 'application/json' },
        redirect: 'error',
        signal: AbortSignal.timeout(180_000),
      });
      if (response.status === 202) continue;
      if (!response.ok) break;
      process.stdout.write(`${JSON.stringify(await response.json())}\n`);
    } catch {
      break;
    }
  }
  lines.close();
  process.stdin.destroy();
}
