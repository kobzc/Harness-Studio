import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, parse, resolve } from 'node:path';
import { resolveCommand, spawnSafe } from '@hs/core';
import { buildSafeCliEnv, isEntrypoint, SANDBOX_DIR } from './common.js';

export interface MakeSandboxOptions {
  dir?: string;
  force?: boolean;
}

export interface SandboxResult {
  dir: string;
  files: string[];
  headSha: string;
  commitCount: number;
}

export interface MakeSandboxCliArgs {
  dir: string;
  force: boolean;
  help: boolean;
}

const SANDBOX_FILES: Record<string, string> = {
  '.gitignore': 'node_modules/\n',
  'package.json': `${JSON.stringify(
    {
      name: 'hs-m0-sandbox',
      version: '0.1.0',
      private: true,
      type: 'module',
      scripts: {
        test: 'node --test src/**/*.test.ts',
      },
    },
    null,
    2,
  )}\n`,
  'README.md': [
    '# M0 Disposable Sandbox',
    '',
    'Deterministic TypeScript project used by Harness Studio M0 probes.',
    'Runs directly in Node 24 (`node --test src/**/*.test.ts`).',
    '',
  ].join('\n'),
  'src/contracts/order.ts': [
    'export interface OrderItem {',
    '  sku: string;',
    '  quantity: number;',
    '  unitPriceCents: number;',
    '  weightGrams: number;',
    '}',
    '',
    'export interface Order {',
    '  id: string;',
    "  customerTier: 'standard' | 'vip';",
    "  destinationRegion: 'domestic' | 'international';",
    '  items: readonly OrderItem[];',
    '}',
    '',
    'export function calculateSubtotal(items: readonly OrderItem[]): number {',
    '  let total = 0;',
    '  for (const item of items) {',
    '    if (!Number.isInteger(item.quantity) || item.quantity < 0) {',
    "      throw new RangeError('Invalid quantity for SKU ' + item.sku);",
    '    }',
    '    if (!Number.isInteger(item.unitPriceCents) || item.unitPriceCents < 0) {',
    "      throw new RangeError('Invalid price for SKU ' + item.sku);",
    '    }',
    '    total += item.quantity * item.unitPriceCents;',
    '  }',
    '  return total;',
    '}',
    '',
  ].join('\n'),
  'src/billing/index.ts': [
    "import { calculateSubtotal, type Order } from '../contracts/order.ts';",
    '',
    'export interface OrderInvoice {',
    '  orderId: string;',
    '  subtotalCents: number;',
    '  discountCents: number;',
    '  taxCents: number;',
    '  shippingCents: number;',
    '  totalCents: number;',
    '}',
    '',
    'export function calculateDiscountCents(order: Order, subtotalCents: number): number {',
    "  if (order.customerTier === 'vip') {",
    '    return Math.round(subtotalCents * 0.1);',
    '  }',
    '  return 0;',
    '}',
    '',
    'export function calculateTaxCents(taxableCents: number, taxRateBps = 800): number {',
    '  if (taxableCents < 0 || taxRateBps < 0) {',
    "    throw new RangeError('Tax inputs must be non-negative');",
    '  }',
    '  return Math.round((taxableCents * taxRateBps) / 10_000);',
    '}',
    '',
    'export function buildOrderInvoice(',
    '  order: Order,',
    '  shippingCents: number,',
    '  taxRateBps = 800,',
    '): OrderInvoice {',
    '  const subtotalCents = calculateSubtotal(order.items);',
    '  const discountCents = calculateDiscountCents(order, subtotalCents);',
    '  const taxableCents = Math.max(0, subtotalCents - discountCents);',
    '  const taxCents = calculateTaxCents(taxableCents, taxRateBps);',
    '  return {',
    '    orderId: order.id,',
    '    subtotalCents,',
    '    discountCents,',
    '    taxCents,',
    '    shippingCents,',
    '    totalCents: taxableCents + taxCents + shippingCents,',
    '  };',
    '}',
    '',
  ].join('\n'),
  'src/shipping/index.ts': [
    "import { calculateSubtotal, type Order } from '../contracts/order.ts';",
    '',
    'export function totalWeightGrams(order: Order): number {',
    '  let weight = 0;',
    '  for (const item of order.items) {',
    '    if (item.weightGrams < 0 || item.quantity < 0) {',
    "      throw new RangeError('Invalid weight for SKU ' + item.sku);",
    '    }',
    '    weight += item.weightGrams * item.quantity;',
    '  }',
    '  return weight;',
    '}',
    '',
    'export function estimateShippingCents(order: Order): number {',
    '  const subtotal = calculateSubtotal(order.items);',
    '  if (order.items.length === 0 || subtotal === 0) {',
    '    return 0;',
    '  }',
    "  if (order.destinationRegion === 'domestic' && subtotal >= 10_000) {",
    '    return 0;',
    '  }',
    '  const weightKg = Math.ceil(totalWeightGrams(order) / 1000);',
    "  const base = order.destinationRegion === 'international' ? 2500 : 800;",
    "  const perKg = order.destinationRegion === 'international' ? 900 : 300;",
    '  return base + Math.max(1, weightKg) * perKg;',
    '}',
    '',
  ].join('\n'),
  'src/catalog/index.ts': [
    "import type { OrderItem } from '../contracts/order.ts';",
    '',
    'export interface CatalogEntry {',
    '  sku: string;',
    '  title: string;',
    '  unitPriceCents: number;',
    '  weightGrams: number;',
    '  inStock: boolean;',
    '}',
    '',
    'export const CATALOG: readonly CatalogEntry[] = [',
    "  { sku: 'BOOK-TS', title: 'TypeScript Handbook', unitPriceCents: 4500, weightGrams: 420, inStock: true },",
    "  { sku: 'MUG-HS', title: 'Studio Ceramic Mug', unitPriceCents: 2200, weightGrams: 350, inStock: true },",
    "  { sku: 'STICKER-PACK', title: 'Developer Sticker Pack', unitPriceCents: 600, weightGrams: 40, inStock: true },",
    "  { sku: 'OUT-OF-STOCK', title: 'Limited Poster', unitPriceCents: 3000, weightGrams: 180, inStock: false },",
    '];',
    '',
    'export function lookupSku(sku: string): CatalogEntry | undefined {',
    '  return CATALOG.find((entry) => entry.sku === sku);',
    '}',
    '',
    'export function validateOrderItems(items: readonly OrderItem[]): {',
    '  valid: boolean;',
    '  errors: string[];',
    '} {',
    '  const errors: string[] = [];',
    '  for (const item of items) {',
    '    const entry = lookupSku(item.sku);',
    '    if (!entry) {',
    "      errors.push('Unknown SKU: ' + item.sku);",
    '      continue;',
    '    }',
    '    if (!entry.inStock) {',
    "      errors.push('Out of stock SKU: ' + item.sku);",
    '    }',
    '    if (item.unitPriceCents !== entry.unitPriceCents) {',
    "      errors.push('Price mismatch for SKU ' + item.sku);",
    '    }',
    '  }',
    '  return { valid: errors.length === 0, errors };',
    '}',
    '',
  ].join('\n'),
  'src/order.test.ts': [
    "import assert from 'node:assert/strict';",
    "import { describe, test } from 'node:test';",
    "import { buildOrderInvoice } from './billing/index.ts';",
    "import { lookupSku, validateOrderItems } from './catalog/index.ts';",
    "import { calculateSubtotal, type Order } from './contracts/order.ts';",
    "import { estimateShippingCents } from './shipping/index.ts';",
    '',
    "describe('m0 sandbox order domain', () => {",
    "  test('calculates subtotal, shipping, and VIP invoice deterministically', () => {",
    '    const book = lookupSku("BOOK-TS");',
    '    const mug = lookupSku("MUG-HS");',
    '    assert.ok(book);',
    '    assert.ok(mug);',
    '',
    '    const order: Order = {',
    "      id: 'ord-001',",
    "      customerTier: 'vip',",
    "      destinationRegion: 'domestic',",
    '      items: [',
    '        { sku: book.sku, quantity: 1, unitPriceCents: book.unitPriceCents, weightGrams: book.weightGrams },',
    '        { sku: mug.sku, quantity: 2, unitPriceCents: mug.unitPriceCents, weightGrams: mug.weightGrams },',
    '      ],',
    '    };',
    '',
    '    const validation = validateOrderItems(order.items);',
    '    assert.deepEqual(validation, { valid: true, errors: [] });',
    '    assert.equal(calculateSubtotal(order.items), 8900);',
    '',
    '    const shipping = estimateShippingCents(order);',
    '    assert.equal(shipping, 1400);',
    '',
    '    const invoice = buildOrderInvoice(order, shipping, 1000);',
    '    assert.deepEqual(invoice, {',
    "      orderId: 'ord-001',",
    '      subtotalCents: 8900,',
    '      discountCents: 890,',
    '      taxCents: 801,',
    '      shippingCents: 1400,',
    '      totalCents: 10_211,',
    '    });',
    '  });',
    '',
    "  test('applies free domestic shipping above threshold and rejects unknown SKUs', () => {",
    '    const book = lookupSku("BOOK-TS");',
    '    assert.ok(book);',
    '',
    '    const order: Order = {',
    "      id: 'ord-002',",
    "      customerTier: 'standard',",
    "      destinationRegion: 'domestic',",
    '      items: [',
    '        { sku: book.sku, quantity: 3, unitPriceCents: book.unitPriceCents, weightGrams: book.weightGrams },',
    '      ],',
    '    };',
    '    assert.equal(estimateShippingCents(order), 0);',
    '',
    '    const badValidation = validateOrderItems([',
    "      { sku: 'MISSING-SKU', quantity: 1, unitPriceCents: 100, weightGrams: 10 },",
    '    ]);',
    '    assert.equal(badValidation.valid, false);',
    '    assert.equal(badValidation.errors.length, 1);',
    '  });',
    '});',
    '',
  ].join('\n'),
};

export function parseMakeSandboxArgs(argv: readonly string[]): MakeSandboxCliArgs {
  let dir = SANDBOX_DIR;
  let force = false;
  let help = false;

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--force') {
      force = true;
      continue;
    }
    if (token === '--help' || token === '-h') {
      help = true;
      continue;
    }
    if (token === '--dir') {
      const value = argv[i + 1];
      if (!value) {
        throw new Error('Missing value for --dir');
      }
      dir = value;
      i += 1;
      continue;
    }
    throw new Error(`Unknown argument: ${token}`);
  }

  return { dir, force, help };
}

async function runGit(
  gitCmd: Awaited<ReturnType<typeof resolveCommand>>,
  cwd: string,
  env: Record<string, string>,
  args: string[],
): Promise<string> {
  const res = await spawnSafe(gitCmd, args, { cwd, env, timeoutMs: 15_000 }).result;
  if (res.code !== 0) {
    throw new Error(`git ${args.join(' ')} failed (${res.code}): ${res.stderr || res.stdout}`);
  }
  return res.stdout.trim();
}

/**
 * Deterministically creates and initializes the disposable M0 TypeScript sandbox repository
 * with an initial Git commit on branch `main`.
 */
export async function makeSandbox(options: MakeSandboxOptions = {}): Promise<SandboxResult> {
  const targetDir = resolve(options.dir ?? SANDBOX_DIR);
  const force = options.force ?? false;

  if (targetDir === parse(targetDir).root) {
    throw new Error(`Refusing to operate on filesystem root: ${targetDir}`);
  }

  if (existsSync(targetDir)) {
    const existingEntries = readdirSync(targetDir);
    if (existingEntries.length > 0) {
      if (!force) {
        throw new Error(
          `Target directory "${targetDir}" is not empty. Re-run with --force to recreate.`,
        );
      }
      rmSync(targetDir, { recursive: true, force: true });
    }
  }

  mkdirSync(targetDir, { recursive: true });

  const writtenFiles: string[] = [];
  for (const [relPath, content] of Object.entries(SANDBOX_FILES)) {
    const fullPath = join(targetDir, relPath);
    mkdirSync(dirname(fullPath), { recursive: true });
    writeFileSync(fullPath, content, 'utf8');
    writtenFiles.push(relPath);
  }

  const env = buildSafeCliEnv();
  const gitCmd = await resolveCommand('git', env);

  await runGit(gitCmd, targetDir, env, ['init', '-b', 'main']);
  await runGit(gitCmd, targetDir, env, ['config', 'user.name', 'Harness Sandbox']);
  await runGit(gitCmd, targetDir, env, ['config', 'user.email', 'sandbox@harness-studio.local']);
  await runGit(gitCmd, targetDir, env, ['add', '-A']);
  await runGit(gitCmd, targetDir, env, ['commit', '-m', 'chore: init m0 sandbox']);

  const headSha = await runGit(gitCmd, targetDir, env, ['rev-parse', 'HEAD']);
  const commitCountRaw = await runGit(gitCmd, targetDir, env, ['rev-list', '--count', 'HEAD']);

  return {
    dir: targetDir,
    files: writtenFiles,
    headSha,
    commitCount: Number(commitCountRaw),
  };
}

async function main(): Promise<void> {
  const args = parseMakeSandboxArgs(process.argv.slice(2));
  if (args.help) {
    process.stdout.write('Usage: node tools/m0/src/make-sandbox.ts [--dir <path>] [--force]\n');
    return;
  }
  const result = await makeSandbox({ dir: args.dir, force: args.force });
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
}

if (isEntrypoint(import.meta.url)) {
  main().catch((err: unknown) => {
    process.stderr.write(`${err instanceof Error ? err.message : String(err)}\n`);
    process.exitCode = 1;
  });
}
