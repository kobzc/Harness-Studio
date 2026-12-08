import { describe, expect, it } from 'vitest';
import { foldForMatch, matchFiles } from './fileMatch';
import type { FileEntry } from './fs';

const file = (path: string): FileEntry => ({
  path,
  name: path.slice(path.lastIndexOf('/') + 1),
  isDir: false,
  sizeBytes: 1,
});

const FILES: FileEntry[] = [
  file('docs/Relatórios/ação.md'),
  file('docs/spec/notes.md'),
  file('src/main.ts'),
  file('src/Configuração.ts'),
  { path: 'docs', name: 'docs', isDir: true, sizeBytes: 0 },
];

describe('fileMatch', () => {
  it('folds case and diacritics (NFD + strip combining marks)', () => {
    expect(foldForMatch('Ação Relatório')).toBe('acao relatorio');
    expect(foldForMatch('CONFIGURAÇÃO')).toBe('configuracao');
  });

  it('matches without accents in the query or in the path, both ways', () => {
    expect(matchFiles(FILES, 'acao').map((hit) => hit.path)).toEqual([
      'docs/Relatórios/ação.md',
      'src/Configuração.ts',
    ]);
    expect(matchFiles(FILES, 'acao.md').map((hit) => hit.path)).toEqual([
      'docs/Relatórios/ação.md',
    ]);
    expect(matchFiles(FILES, 'relatorios').map((hit) => hit.path)).toEqual([
      'docs/Relatórios/ação.md',
    ]);
    expect(matchFiles(FILES, 'configuração').map((hit) => hit.path)).toEqual([
      'src/Configuração.ts',
    ]);
    // A query typed with a decomposed accent still matches the composed path.
    expect(matchFiles(FILES, 'ac\u0327a\u0303o.md').map((hit) => hit.path)).toEqual([
      'docs/Relatórios/ação.md',
    ]);
  });

  it('requires every word, ranks file-name matches first and skips folders', () => {
    expect(matchFiles(FILES, 'docs md').map((hit) => hit.path)).toEqual([
      'docs/Relatórios/ação.md',
      'docs/spec/notes.md',
    ]);
    expect(matchFiles(FILES, 'notes').map((hit) => hit.path)).toEqual(['docs/spec/notes.md']);
    expect(matchFiles(FILES, 'docs').every((hit) => hit.path !== 'docs')).toBe(true);
    expect(matchFiles(FILES, 'main')[0]?.path).toBe('src/main.ts');
  });

  it('an empty query lists files up to the limit; no match is an empty list', () => {
    expect(matchFiles(FILES, '   ', 2)).toHaveLength(2);
    expect(matchFiles(FILES, 'zzz')).toEqual([]);
  });
});
