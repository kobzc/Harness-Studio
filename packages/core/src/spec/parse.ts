import { createHash } from 'node:crypto';

export interface ParsedSpecItem {
  id: string;
  text: string;
  checked: boolean;
  file: string;
  line: number;
  idStable: boolean;
}

const FENCE_OPEN_REGEX = /^\s*(`{3,}|~{3,})(.*)$/;
const CHECKLIST_LINE_REGEX = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]\s+(.*)$/;
const HTML_COMMENT_ID_REGEX = /<!--\s*id\s*:\s*([A-Za-z0-9][A-Za-z0-9._-]*)\s*-->/i;
const BRACKETED_ID_REGEX =
  /^(?:\*\*|__|`)?\[([A-Za-z][A-Za-z0-9._-]*\d[A-Za-z0-9._-]*)\](?:\*\*|__|`)?(?:\s*[:—–-]\s*|\s+)(.+)$/;
const BOLD_OR_CODE_PREFIX_ID_REGEX =
  /^(\*\*|__|`)([A-Z][A-Za-z0-9]*(?:[-_.][A-Za-z0-9]+)*)(:)?\1(\s*[:—–]\s*|\s+-\s+|\s+)(.+)$/;
const BARE_PREFIX_ID_REGEX =
  /^([A-Z][A-Za-z0-9]*(?:[-_.][A-Za-z0-9]+)*)(?:\s*[:—–]\s*|\s+-\s+)(.+)$/;

function normalizeSpecFilePath(filePath: string): string {
  let normalized = filePath.replace(/\\/g, '/');
  while (normalized.startsWith('./')) {
    normalized = normalized.slice(2);
  }
  return normalized;
}

function isClosingFence(line: string, fenceChar: string, fenceLen: number): boolean {
  const trimmed = line.trim();
  if (trimmed.length < fenceLen) {
    return false;
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] !== fenceChar) {
      return false;
    }
  }
  return true;
}

function extractExplicitId(rawText: string): { id: string; text: string } | null {
  const commentMatch = HTML_COMMENT_ID_REGEX.exec(rawText);
  if (commentMatch?.[1]) {
    const id = commentMatch[1];
    const cleaned = rawText
      .replace(HTML_COMMENT_ID_REGEX, ' ')
      .replace(/\s{2,}/g, ' ')
      .trim();
    return { id, text: cleaned };
  }

  const bracketMatch = BRACKETED_ID_REGEX.exec(rawText);
  if (bracketMatch?.[1] && bracketMatch[2]) {
    return {
      id: bracketMatch[1],
      text: bracketMatch[2].trim(),
    };
  }

  const styledPrefixMatch = BOLD_OR_CODE_PREFIX_ID_REGEX.exec(rawText);
  if (styledPrefixMatch?.[2] && styledPrefixMatch[4] && styledPrefixMatch[5]) {
    const candidateId = styledPrefixMatch[2];
    const hadInnerColon = styledPrefixMatch[3] === ':';
    const separator = styledPrefixMatch[4];
    const rest = styledPrefixMatch[5].trim();
    const hasDelimiter = hadInnerColon || /[:—–-]/.test(separator);
    if (/\d/.test(candidateId) && hasDelimiter && rest.length > 0) {
      return {
        id: candidateId,
        text: rest,
      };
    }
  }

  const barePrefixMatch = BARE_PREFIX_ID_REGEX.exec(rawText);
  if (barePrefixMatch?.[1] && barePrefixMatch[2]) {
    const candidateId = barePrefixMatch[1];
    const rest = barePrefixMatch[2].trim();
    if (/\d/.test(candidateId) && rest.length > 0) {
      return {
        id: candidateId,
        text: rest,
      };
    }
  }

  return null;
}

function computeFallbackId(file: string, text: string, occurrence: number): string {
  const normalizedText = text.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
  const payload =
    occurrence === 1 ? `${file}\0${normalizedText}` : `${file}\0${normalizedText}#${occurrence}`;
  const digest = createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 12);
  return `spec-${digest}`;
}

/**
 * Parses Markdown checklist items (`[ ]`, `[x]`, `[X]`) from a Spec document,
 * ignoring fenced code blocks and preserving 1-based line numbers and UTF-8 text.
 */
export function parseSpecMarkdown(content: string, filePath: string): ParsedSpecItem[] {
  const file = normalizeSpecFilePath(filePath);
  const cleanedContent = content.startsWith('\uFEFF') ? content.slice(1) : content;
  const lines = cleanedContent.split(/\r?\n/);

  const items: ParsedSpecItem[] = [];
  const fallbackCounts = new Map<string, number>();

  let activeFenceChar: string | null = null;
  let activeFenceLen = 0;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';

    if (activeFenceChar !== null) {
      if (isClosingFence(line, activeFenceChar, activeFenceLen)) {
        activeFenceChar = null;
        activeFenceLen = 0;
      }
      continue;
    }

    const fenceMatch = FENCE_OPEN_REGEX.exec(line);
    if (fenceMatch?.[1]) {
      const marker = fenceMatch[1];
      const info = fenceMatch[2] ?? '';
      const char = marker[0] ?? '`';
      // Per CommonMark, backtick fence info strings cannot contain backticks
      if (char !== '`' || !info.includes('`')) {
        activeFenceChar = char;
        activeFenceLen = marker.length;
        continue;
      }
    }

    const checklistMatch = CHECKLIST_LINE_REGEX.exec(line);
    if (!checklistMatch) {
      continue;
    }

    const checkMark = checklistMatch[1] ?? ' ';
    const rawText = (checklistMatch[2] ?? '').trim();
    if (rawText.length === 0) {
      continue;
    }

    const checked = checkMark === 'x' || checkMark === 'X';
    const explicit = extractExplicitId(rawText);

    if (explicit) {
      items.push({
        id: explicit.id,
        text: explicit.text,
        checked,
        file,
        line: i + 1,
        idStable: true,
      });
      continue;
    }

    const key = `${file}\0${rawText.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase()}`;
    const occurrence = (fallbackCounts.get(key) ?? 0) + 1;
    fallbackCounts.set(key, occurrence);

    items.push({
      id: computeFallbackId(file, rawText, occurrence),
      text: rawText,
      checked,
      file,
      line: i + 1,
      idStable: false,
    });
  }

  return items;
}
