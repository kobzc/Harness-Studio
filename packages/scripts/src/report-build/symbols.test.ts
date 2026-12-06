import { describe, expect, it } from 'vitest';
import { extractSymbols, HEURISTIC_REGEX_DISCLAIMER } from './symbols.js';

describe('report-build/symbols extractSymbols', () => {
  it('extracts TypeScript/JavaScript symbols with heuristic-regex method and disclaimer', () => {
    const tsSource = [
      '// export function ignoredComment() {}',
      'export interface ReportPayload {',
      '  markdown: string;',
      '}',
      'export type ReportMode = "full" | "compact";',
      'export class ReportBuilder {',
      '  run() {}',
      '}',
      'export async function buildReport(input: ReportPayload) {',
      '  return input;',
      '}',
      'export const SUMMARY_TARGET = 120;',
      'const helperArrow = (x: number) => x + 1;',
      'export enum ReportStatus { Ok = "ok" }',
    ].join('\n');

    const result = extractSymbols(tsSource, 'packages/scripts/src/report-build/index.ts');

    expect(result.method).toBe('heuristic-regex');
    expect(result.language).toBe('ts-js');
    expect(result.disclaimer).toBe(HEURISTIC_REGEX_DISCLAIMER);
    expect(result.disclaimer.toLowerCase()).toMatch(/heurístic.*regex|regex.*heurístic/);
    expect(result.symbols).toEqual([
      { name: 'ReportPayload', kind: 'interface', line: 2 },
      { name: 'ReportMode', kind: 'type', line: 5 },
      { name: 'ReportBuilder', kind: 'class', line: 6 },
      { name: 'buildReport', kind: 'function', line: 9 },
      { name: 'SUMMARY_TARGET', kind: 'const', line: 12 },
      { name: 'helperArrow', kind: 'const', line: 13 },
      { name: 'ReportStatus', kind: 'enum', line: 14 },
    ]);
  });

  it('extracts Rust symbols (fn, struct, enum, trait, impl) labeled heuristic-regex', () => {
    const rustSource = [
      '// pub fn ignored_comment() {}',
      'pub struct CoreSupervisor {',
      '  pid: u32,',
      '}',
      'pub enum CoreState { Starting, Ready }',
      'pub trait HealthCheck {',
      '  fn ping(&self) -> bool;',
      '}',
      'impl HealthCheck for CoreSupervisor {',
      '  pub async fn check_ready(&self) -> bool { true }',
      '}',
      'impl CoreSupervisor {',
      '  fn internal_helper() {}',
      '}',
    ].join('\n');

    const result = extractSymbols(rustSource, 'apps/desktop/src-tauri/src/core.rs');

    expect(result.method).toBe('heuristic-regex');
    expect(result.language).toBe('rust');
    expect(result.symbols).toEqual([
      { name: 'CoreSupervisor', kind: 'struct', line: 2 },
      { name: 'CoreState', kind: 'enum', line: 5 },
      { name: 'HealthCheck', kind: 'trait', line: 6 },
      { name: 'ping', kind: 'fn', line: 7 },
      { name: 'HealthCheck for CoreSupervisor', kind: 'impl', line: 9 },
      { name: 'check_ready', kind: 'fn', line: 10 },
      { name: 'CoreSupervisor', kind: 'impl', line: 12 },
      { name: 'internal_helper', kind: 'fn', line: 13 },
    ]);
  });

  it('extracts Python def and class declarations and returns empty list for unknown extensions', () => {
    const pySource = [
      '# def ignored(): pass',
      'class ReportRunner:',
      '    pass',
      'async def run_report(cfg):',
      '    return cfg',
    ].join('\n');

    const pyResult = extractSymbols(pySource, 'scripts/report.py');
    expect(pyResult.method).toBe('heuristic-regex');
    expect(pyResult.language).toBe('python');
    expect(pyResult.symbols).toEqual([
      { name: 'ReportRunner', kind: 'class', line: 2 },
      { name: 'run_report', kind: 'def', line: 4 },
    ]);

    const mdResult = extractSymbols('# Heading\nexport function nope() {}', 'README.md');
    expect(mdResult.method).toBe('heuristic-regex');
    expect(mdResult.language).toBe('unknown');
    expect(mdResult.symbols).toEqual([]);
  });
});
