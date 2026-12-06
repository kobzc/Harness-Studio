import { extname } from 'node:path';

export type SymbolKind =
  | 'function'
  | 'class'
  | 'interface'
  | 'type'
  | 'const'
  | 'let'
  | 'enum'
  | 'fn'
  | 'struct'
  | 'trait'
  | 'impl'
  | 'def';

export type SymbolLanguage = 'ts-js' | 'rust' | 'python' | 'unknown';

export interface ExtractedSymbol {
  name: string;
  kind: SymbolKind;
  line: number;
}

export interface SymbolExtractionResult {
  filePath: string;
  language: SymbolLanguage;
  method: 'heuristic-regex';
  disclaimer: string;
  symbols: ExtractedSymbol[];
}

export const HEURISTIC_REGEX_DISCLAIMER =
  'Extraído por regex heurístico (não substitui AST completo).';

const TS_JS_EXTENSIONS = new Set(['.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs']);

function detectLanguage(filePath: string): SymbolLanguage {
  const ext = extname(filePath).toLowerCase();
  if (TS_JS_EXTENSIONS.has(ext)) {
    return 'ts-js';
  }
  if (ext === '.rs') {
    return 'rust';
  }
  if (ext === '.py') {
    return 'python';
  }
  return 'unknown';
}

/** Returns true when `filePath` has a file extension supported by heuristic regex symbol extraction. */
export function isSupportedSymbolFile(filePath: string): boolean {
  return detectLanguage(filePath) !== 'unknown';
}

const TS_FUNCTION_RE =
  /^\s*(?:export\s+(?:default\s+)?)?(?:async\s+)?function\s+([A-Za-z_$][\w$]*)\b/;
const TS_CLASS_RE = /^\s*(?:export\s+(?:default\s+)?)?(?:abstract\s+)?class\s+([A-Za-z_$][\w$]*)\b/;
const TS_INTERFACE_RE = /^\s*(?:export\s+)?interface\s+([A-Za-z_$][\w$]*)\b/;
const TS_TYPE_RE = /^\s*(?:export\s+)?type\s+([A-Za-z_$][\w$]*)\s*(?:<[^=]*>)?\s*=/;
const TS_ENUM_RE = /^\s*(?:export\s+)?(?:const\s+)?enum\s+([A-Za-z_$][\w$]*)\b/;
const TS_EXPORT_BINDING_RE = /^\s*export\s+(const|let)\s+([A-Za-z_$][\w$]*)\b/;
const TS_ARROW_BINDING_RE =
  /^\s*(const|let)\s+([A-Za-z_$][\w$]*)\s*(?::[^=]+)?=\s*(?:async\s+)?(?:\([^)]*\)|[A-Za-z_$][\w$]*)\s*=>/;

const RUST_FN_RE =
  /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?(?:unsafe\s+)?(?:const\s+)?(?:extern\s+"[^"]+"\s+)?fn\s+([A-Za-z_]\w*)\b/;
const RUST_STRUCT_RE = /^\s*(?:pub(?:\([^)]*\))?\s+)?struct\s+([A-Za-z_]\w*)\b/;
const RUST_ENUM_RE = /^\s*(?:pub(?:\([^)]*\))?\s+)?enum\s+([A-Za-z_]\w*)\b/;
const RUST_TRAIT_RE = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:unsafe\s+)?trait\s+([A-Za-z_]\w*)\b/;
const RUST_IMPL_RE =
  /^\s*(?:unsafe\s+)?impl(?:<[^>]*>)?\s+(?:([A-Za-z_][\w:]*)(?:<[^>]*>)?\s+for\s+)?([A-Za-z_][\w:]*)/;

const PY_DEF_RE = /^\s*(?:async\s+)?def\s+([A-Za-z_]\w*)\s*\(/;
const PY_CLASS_RE = /^\s*class\s+([A-Za-z_]\w*)(?:\s*\(|\s*:)/;

function extractTsJsLine(line: string): { name: string; kind: SymbolKind } | null {
  const trimmed = line.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  ) {
    return null;
  }

  let match = TS_FUNCTION_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'function' };
  }

  match = TS_CLASS_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'class' };
  }

  match = TS_INTERFACE_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'interface' };
  }

  match = TS_TYPE_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'type' };
  }

  match = TS_ENUM_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'enum' };
  }

  match = TS_EXPORT_BINDING_RE.exec(line);
  if (match?.[1] && match[2]) {
    return { name: match[2], kind: match[1] === 'let' ? 'let' : 'const' };
  }

  match = TS_ARROW_BINDING_RE.exec(line);
  if (match?.[1] && match[2]) {
    return { name: match[2], kind: match[1] === 'let' ? 'let' : 'const' };
  }

  return null;
}

function extractRustLine(line: string): { name: string; kind: SymbolKind } | null {
  const trimmed = line.trim();
  if (
    trimmed.length === 0 ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/*') ||
    trimmed.startsWith('*')
  ) {
    return null;
  }

  let match = RUST_FN_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'fn' };
  }

  match = RUST_STRUCT_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'struct' };
  }

  match = RUST_ENUM_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'enum' };
  }

  match = RUST_TRAIT_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'trait' };
  }

  match = RUST_IMPL_RE.exec(line);
  if (match?.[2]) {
    const implName = match[1] ? `${match[1]} for ${match[2]}` : match[2];
    return { name: implName, kind: 'impl' };
  }

  return null;
}

function extractPythonLine(line: string): { name: string; kind: SymbolKind } | null {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.startsWith('#')) {
    return null;
  }

  let match = PY_CLASS_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'class' };
  }

  match = PY_DEF_RE.exec(line);
  if (match?.[1]) {
    return { name: match[1], kind: 'def' };
  }

  return null;
}

/**
 * Extracts declared/exported code symbols using deterministic line-oriented regex heuristics.
 * Always labeled `method: 'heuristic-regex'` with an explicit non-AST disclaimer.
 */
export function extractSymbols(source: string, filePath: string): SymbolExtractionResult {
  const language = detectLanguage(filePath);
  if (language === 'unknown' || source.length === 0) {
    return {
      filePath,
      language,
      method: 'heuristic-regex',
      disclaimer: HEURISTIC_REGEX_DISCLAIMER,
      symbols: [],
    };
  }

  const lines = source.split(/\r?\n/);
  const symbols: ExtractedSymbol[] = [];
  const seen = new Set<string>();

  for (let i = 0; i < lines.length; i += 1) {
    const lineText = lines[i] ?? '';
    let found: { name: string; kind: SymbolKind } | null = null;
    if (language === 'ts-js') {
      found = extractTsJsLine(lineText);
    } else if (language === 'rust') {
      found = extractRustLine(lineText);
    } else if (language === 'python') {
      found = extractPythonLine(lineText);
    }

    if (found) {
      const lineNumber = i + 1;
      const dedupeKey = `${lineNumber}:${found.kind}:${found.name}`;
      if (!seen.has(dedupeKey)) {
        seen.add(dedupeKey);
        symbols.push({
          name: found.name,
          kind: found.kind,
          line: lineNumber,
        });
      }
    }
  }

  return {
    filePath,
    language,
    method: 'heuristic-regex',
    disclaimer: HEURISTIC_REGEX_DISCLAIMER,
    symbols,
  };
}
