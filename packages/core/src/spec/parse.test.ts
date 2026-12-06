import { describe, expect, it } from 'vitest';
import { parseSpecMarkdown } from './parse.js';

describe('spec/parse', () => {
  it('parses [ ], [x], and [X] checklists with 1-based line numbers and normalized paths', () => {
    const md = [
      '# Especificação',
      '',
      '- [ ] Configurar autenticação local <!-- id: AUTH-1 -->',
      '- [x] [REQ-02] Validar cota em 3 estados',
      '* [X] **AC-3**: Login retorna 401 com token inválido',
      '  - [ ] F1: Criar tela inicial com acentuação (ação)',
      '+ [x] T1.11 — Parser da Spec com evidência',
      '- [ ] Item sem ID explícito com verificação',
    ].join('\n');

    const items = parseSpecMarkdown(md, 'docs\\SPEC.md');

    expect(items).toHaveLength(6);
    expect(items[0]).toEqual({
      id: 'AUTH-1',
      text: 'Configurar autenticação local',
      checked: false,
      file: 'docs/SPEC.md',
      line: 3,
      idStable: true,
    });
    expect(items[1]).toEqual({
      id: 'REQ-02',
      text: 'Validar cota em 3 estados',
      checked: true,
      file: 'docs/SPEC.md',
      line: 4,
      idStable: true,
    });
    expect(items[2]).toEqual({
      id: 'AC-3',
      text: 'Login retorna 401 com token inválido',
      checked: true,
      file: 'docs/SPEC.md',
      line: 5,
      idStable: true,
    });
    expect(items[3]).toEqual({
      id: 'F1',
      text: 'Criar tela inicial com acentuação (ação)',
      checked: false,
      file: 'docs/SPEC.md',
      line: 6,
      idStable: true,
    });
    expect(items[4]).toEqual({
      id: 'T1.11',
      text: 'Parser da Spec com evidência',
      checked: true,
      file: 'docs/SPEC.md',
      line: 7,
      idStable: true,
    });
    expect(items[5]).toMatchObject({
      text: 'Item sem ID explícito com verificação',
      checked: false,
      file: 'docs/SPEC.md',
      line: 8,
      idStable: false,
    });
    expect(items[5]?.id).toMatch(/^spec-[0-9a-f]{12}$/);
  });

  it('produces identical deterministic results for CRLF, LF, and UTF-8 BOM', () => {
    const lines = [
      '# Spec',
      '- [ ] Item sem ID para verificação determinística',
      '- [x] **REQ-10:** Suporte a caminhos com espaços e ação',
    ];
    const lf = parseSpecMarkdown(lines.join('\n'), 'docs/SPEC.md');
    const crlfWithBom = parseSpecMarkdown(`\uFEFF${lines.join('\r\n')}`, 'docs/SPEC.md');

    expect(crlfWithBom).toEqual(lf);
    expect(lf[1]).toEqual({
      id: 'REQ-10',
      text: 'Suporte a caminhos com espaços e ação',
      checked: true,
      file: 'docs/SPEC.md',
      line: 3,
      idStable: true,
    });
  });

  it('skips checkboxes inside fenced code blocks (backticks and tildes)', () => {
    const md = [
      '- [ ] Real item before fence <!-- id: REAL-1 -->',
      '```markdown',
      '- [x] Fake item inside backtick fence <!-- id: FAKE-1 -->',
      '- [ ] Another fake item',
      '```',
      '~~~',
      '- [X] Fake item inside tilde fence',
      '~~~',
      '- [x] Real item with `inline code` and [link](https://example.com)',
    ].join('\n');

    const items = parseSpecMarkdown(md, 'SPEC.md');
    expect(items).toHaveLength(2);
    expect(items[0]).toMatchObject({
      id: 'REAL-1',
      checked: false,
      line: 1,
      idStable: true,
    });
    expect(items[1]).toMatchObject({
      text: 'Real item with `inline code` and [link](https://example.com)',
      checked: true,
      line: 9,
      idStable: false,
    });
  });

  it('assigns unique deterministic fallback IDs for duplicate unnamed items', () => {
    const md = ['- [ ] Repeated task', '- [ ] Repeated task'].join('\n');
    const first = parseSpecMarkdown(md, 'SPEC.md');
    const second = parseSpecMarkdown(md, 'SPEC.md');

    expect(first).toEqual(second);
    expect(first).toHaveLength(2);
    expect(first[0]?.idStable).toBe(false);
    expect(first[1]?.idStable).toBe(false);
    expect(first[0]?.id).not.toBe(first[1]?.id);
  });
});
