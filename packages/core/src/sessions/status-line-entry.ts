import { collectStatusLine } from './status-line.js';

await collectStatusLine(process.argv[2]).catch(() => undefined);
