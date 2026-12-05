import { type Dirent, existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join, resolve } from 'node:path';
import { isFableModel, normalizeModelId } from './plans.js';

export interface ClaudeAgentScanEntry {
  /** Agent display name from frontmatter `name:` or filename stem. */
  readonly name: string;
  /** Markdown filename inside `.claude/agents/`. */
  readonly fileName: string;
  /** Absolute path to the agent markdown file. */
  readonly filePath: string;
  /** Raw `model:` value from YAML frontmatter, or `null` when omitted or unreadable. */
  readonly model: string | null;
  /** Canonical Claude model ID (or `null` when omitted, unreadable, or `'inherit'`). */
  readonly normalizedModel: string | null;
  /** True when the agent declares a Fable model variant. */
  readonly isFable: boolean;
  /** Non-fatal parse/read warning for malformed files. */
  readonly warning: string | null;
}

export interface ClaudeAgentsScanResult {
  readonly projectRoot: string;
  readonly agentsDir: string;
  readonly exists: boolean;
  readonly agents: readonly ClaudeAgentScanEntry[];
  /** Deduplicated declared models (excluding `null` and `'inherit'`). */
  readonly models: readonly string[];
  /** Agents whose declared model is a Fable variant. */
  readonly fableAgents: readonly ClaudeAgentScanEntry[];
  /** Non-fatal warnings encountered while reading/parsing agent files. */
  readonly warnings: readonly string[];
}

interface ParsedYamlScalar {
  readonly value: string | null;
  readonly warning: string | null;
}

function parseYamlScalar(rawValue: string, key: string, fileName: string): ParsedYamlScalar {
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return { value: null, warning: null };
  }

  const quote = trimmed[0];
  if (quote === '"' || quote === "'") {
    let end = -1;
    for (let i = 1; i < trimmed.length; i += 1) {
      if (quote === '"' && trimmed[i] === '\\' && i + 1 < trimmed.length) {
        i += 1;
        continue;
      }
      if (trimmed[i] === quote) {
        end = i;
        break;
      }
    }
    if (end === -1) {
      return {
        value: null,
        warning: `Malformed YAML scalar for "${key}" in ${fileName}: unclosed ${quote} quote`,
      };
    }
    const inner = trimmed.slice(1, end).trim();
    return { value: inner.length > 0 ? inner : null, warning: null };
  }

  // Strip unquoted YAML inline comments (` # ...` or `\t# ...`).
  let unquoted = trimmed;
  for (let i = 0; i < trimmed.length; i += 1) {
    if (trimmed[i] === '#' && (i === 0 || trimmed[i - 1] === ' ' || trimmed[i - 1] === '\t')) {
      unquoted = trimmed.slice(0, i).trim();
      break;
    }
  }

  if (unquoted.length === 0 || unquoted === '~' || unquoted.toLowerCase() === 'null') {
    return { value: null, warning: null };
  }
  return { value: unquoted, warning: null };
}

interface FrontmatterParseResult {
  readonly fields: Record<string, string | null>;
  readonly warning: string | null;
}

function parseFrontmatter(content: string, fileName: string): FrontmatterParseResult {
  // Strip optional UTF-8 BOM and normalize CRLF/CR to LF.
  const normalized = content.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  const lines = normalized.split('\n');
  const firstLine = lines[0]?.trim() ?? '';

  if (firstLine !== '---') {
    return { fields: {}, warning: null };
  }

  let closingIndex = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const candidate = lines[i]?.trim() ?? '';
    if (candidate === '---' || candidate === '...') {
      closingIndex = i;
      break;
    }
  }

  if (closingIndex === -1) {
    return {
      fields: {},
      warning: `Malformed YAML frontmatter in ${fileName}: missing closing delimiter`,
    };
  }

  const fields: Record<string, string | null> = {};
  const scalarWarnings: string[] = [];
  for (let i = 1; i < closingIndex; i += 1) {
    const line = lines[i] ?? '';
    const trimmed = line.trim();
    if (trimmed.length === 0 || trimmed.startsWith('#')) {
      continue;
    }
    // Only inspect top-level keys (column 0, non-indented).
    if (line.startsWith(' ') || line.startsWith('\t')) {
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) {
      continue;
    }
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const rawValue = line.slice(colonIdx + 1);
    if (key === 'name' || key === 'model') {
      const scalar = parseYamlScalar(rawValue, key, fileName);
      fields[key] = scalar.value;
      if (scalar.warning !== null) {
        scalarWarnings.push(scalar.warning);
      }
    }
  }

  return {
    fields,
    warning: scalarWarnings.length > 0 ? scalarWarnings.join('; ') : null,
  };
}

/**
 * Scans `<projectRoot>/.claude/agents/*.md` YAML frontmatter to discover subagent
 * `model:` declarations (including `fable` / `claude-fable-*`).
 *
 * Handles UTF-8, BOM, CRLF, Windows paths with spaces/accents, missing directories,
 * and malformed files gracefully without throwing.
 */
export function scanClaudeAgentModels(projectRoot: string): ClaudeAgentsScanResult {
  const resolvedRoot = resolve(projectRoot);
  const agentsDir = join(resolvedRoot, '.claude', 'agents');

  if (!existsSync(agentsDir)) {
    return {
      projectRoot: resolvedRoot,
      agentsDir,
      exists: false,
      agents: [],
      models: [],
      fableAgents: [],
      warnings: [],
    };
  }

  let dirEntries: Dirent<string>[];
  try {
    dirEntries = readdirSync(agentsDir, { encoding: 'utf8', withFileTypes: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return {
      projectRoot: resolvedRoot,
      agentsDir,
      exists: false,
      agents: [],
      models: [],
      fableAgents: [],
      warnings: [`Failed to read ${agentsDir}: ${message}`],
    };
  }

  const mdFiles = dirEntries
    .filter((entry) => entry.isFile() && extname(entry.name).toLowerCase() === '.md')
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const agents: ClaudeAgentScanEntry[] = [];
  const warnings: string[] = [];
  const seenModels = new Set<string>();
  const models: string[] = [];
  const fableAgents: ClaudeAgentScanEntry[] = [];

  for (const fileName of mdFiles) {
    const filePath = join(agentsDir, fileName);
    const stem = basename(fileName, extname(fileName));

    let content: string;
    try {
      content = readFileSync(filePath, 'utf8');
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const warning = `Failed to read ${fileName}: ${message}`;
      warnings.push(warning);
      agents.push({
        name: stem,
        fileName,
        filePath,
        model: null,
        normalizedModel: null,
        isFable: false,
        warning,
      });
      continue;
    }

    const parsed = parseFrontmatter(content, fileName);
    if (parsed.warning !== null) {
      warnings.push(parsed.warning);
    }

    const name = parsed.fields.name ?? stem;
    const rawModel = parsed.fields.model ?? null;
    const isInherit = rawModel !== null && rawModel.toLowerCase() === 'inherit';
    const normalizedModel =
      rawModel !== null && !isInherit ? normalizeModelId('claude', rawModel) : null;
    const fable = rawModel !== null && !isInherit && isFableModel(rawModel);

    if (rawModel !== null && !isInherit && !seenModels.has(rawModel)) {
      seenModels.add(rawModel);
      models.push(rawModel);
    }

    const entry: ClaudeAgentScanEntry = {
      name,
      fileName,
      filePath,
      model: rawModel,
      normalizedModel,
      isFable: fable,
      warning: parsed.warning,
    };

    agents.push(entry);
    if (fable) {
      fableAgents.push(entry);
    }
  }

  return {
    projectRoot: resolvedRoot,
    agentsDir,
    exists: true,
    agents,
    models,
    fableAgents,
    warnings,
  };
}
