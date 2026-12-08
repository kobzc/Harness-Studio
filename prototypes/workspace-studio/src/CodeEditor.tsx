import { javascript } from '@codemirror/lang-javascript';
import { json } from '@codemirror/lang-json';
import { markdown } from '@codemirror/lang-markdown';
import { rust } from '@codemirror/lang-rust';
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { EditorSelection, EditorState, type Extension } from '@codemirror/state';
import {
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  keymap,
  lineNumbers,
} from '@codemirror/view';
import { tags } from '@lezer/highlight';
import { AlertTriangle, ChevronDown, ChevronUp, Search, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FILE_CONTENT } from './data';
import { useStore } from './store';
import { SimTag } from './ui';

// Um único HighlightStyle que lê variáveis CSS: funciona em claro e escuro sem trocar tema.
const hsHighlight = HighlightStyle.define([
  { tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword], color: 'var(--syn-kw)' },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syn-str)' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)], color: 'var(--syn-num)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator], color: 'var(--syn-op)' },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: 'var(--syn-var)' },
  { tag: [tags.self, tags.regexp, tags.escape], color: 'var(--syn-special)' },
  { tag: [tags.function(tags.variableName), tags.function(tags.propertyName)], color: 'var(--syn-fn)' },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--syn-type)' },
  { tag: [tags.comment, tags.lineComment, tags.blockComment], color: 'var(--syn-com)', fontStyle: 'italic' },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--syn-prop)' },
  { tag: [tags.heading], color: 'var(--syn-fn)', fontWeight: '700' },
  { tag: [tags.link, tags.url], color: 'var(--syn-type)', textDecoration: 'underline' },
]);

function languageFor(path: string): Extension[] {
  if (/\.(tsx?|jsx?|mjs)$/.test(path)) return [javascript({ typescript: /\.tsx?$/.test(path), jsx: /x$/.test(path) })];
  if (path.endsWith('.json')) return [json()];
  if (path.endsWith('.md')) return [markdown()];
  if (path.endsWith('.rs')) return [rust()];
  return [];
}

export function languageLabel(path: string): string {
  if (/\.tsx$/.test(path)) return 'TypeScript React';
  if (/\.ts$/.test(path)) return 'TypeScript';
  if (path.endsWith('.json')) return 'JSON';
  if (path.endsWith('.md')) return 'Markdown';
  if (path.endsWith('.rs')) return 'Rust';
  if (path.endsWith('.yaml')) return 'YAML';
  return 'Texto';
}

export function CodeEditor({ path, active }: { path: string; active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const saved = useRef<string>(FILE_CONTENT[path] ?? `// ${path}\n// Conteúdo simulado.\n`);
  const setDirty = useStore((s) => s.setDirty);
  const setCursor = useStore((s) => s.setCursor);
  const toast = useStore((s) => s.toast);
  const dirty = useStore((s) => s.dirty[path] ?? false);
  const [findOpen, setFindOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [conflict, setConflict] = useState(false);
  const findInput = useRef<HTMLInputElement>(null);

  const save = () => {
    const v = view.current;
    if (!v) return;
    if (conflict) {
      toast('Resolva o conflito com o arquivo em disco antes de salvar.');
      return;
    }
    saved.current = v.state.doc.toString();
    setDirty(path, false);
    toast(`${path.split('/').pop()} salvo (simulado). Na versão real: fs_write_file com hash esperado.`);
  };
  const saveRef = useRef(save);
  saveRef.current = save;

  useEffect(() => {
    if (!host.current) return;
    const state = EditorState.create({
      doc: saved.current,
      extensions: [
        lineNumbers(),
        highlightActiveLineGutter(),
        highlightActiveLine(),
        drawSelection(),
        syntaxHighlighting(hsHighlight),
        ...languageFor(path),
        keymap.of([
          {
            key: 'Mod-s',
            preventDefault: true,
            run: () => {
              saveRef.current();
              return true;
            },
          },
          {
            key: 'Mod-f',
            preventDefault: true,
            run: () => {
              setFindOpen(true);
              window.setTimeout(() => findInput.current?.select(), 0);
              return true;
            },
          },
        ]),
        EditorView.updateListener.of((u) => {
          if (u.docChanged) setDirty(path, u.state.doc.toString() !== saved.current);
          if (u.selectionSet || u.docChanged || u.focusChanged) {
            const head = u.state.selection.main.head;
            const line = u.state.doc.lineAt(head);
            setCursor({ line: line.number, col: head - line.from + 1 });
          }
        }),
      ],
    });
    view.current = new EditorView({ state, parent: host.current });
    return () => {
      view.current?.destroy();
      view.current = null;
    };
  }, [path, setDirty, setCursor]);

  const find = (dir: 1 | -1) => {
    const v = view.current;
    if (!v || !query) return;
    const doc = v.state.doc.toString().toLowerCase();
    const q = query.toLowerCase();
    const from = v.state.selection.main;
    let idx = dir === 1 ? doc.indexOf(q, from.to) : doc.lastIndexOf(q, Math.max(0, from.from - 1));
    if (idx < 0) idx = dir === 1 ? doc.indexOf(q) : doc.lastIndexOf(q);
    if (idx < 0) {
      toast(`Nenhuma ocorrência de "${query}".`);
      return;
    }
    v.dispatch({
      selection: EditorSelection.single(idx, idx + q.length),
      effects: EditorView.scrollIntoView(idx, { y: 'center' }),
    });
    v.focus();
  };

  return (
    <div className="flex h-full min-h-0 flex-col" style={{ display: active ? 'flex' : 'none' }}>
      <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface-2 px-3 hs-xs text-muted" style={{ height: 'calc(var(--row) + 2px)' }}>
        <span className="hs-code truncate">{path.split('/').join(' › ')}</span>
        {dirty && <span className="text-warn">não salvo</span>}
        <span className="flex-1" />
        <button
          type="button"
          className="hs-btn hs-btn-ghost"
          onClick={() => setConflict(true)}
          title="Demonstra o aviso de conflito quando o arquivo muda em disco"
        >
          Simular alteração externa
        </button>
        <button type="button" className="hs-icon-btn" onClick={() => setFindOpen((o) => !o)} aria-label="Buscar no arquivo (Ctrl+F)">
          <Search size={14} />
        </button>
        <SimTag label="Conteúdo simulado" />
      </div>
      {conflict && (
        <div className="flex shrink-0 items-center gap-3 border-b border-line px-3 py-2 hs-sm" style={{ background: 'var(--warn-soft)' }} role="alert">
          <AlertTriangle size={15} className="text-warn" />
          <span className="flex-1">
            {path.split('/').pop()} mudou no disco depois que você abriu. {dirty ? 'Você tem alterações não salvas.' : ''}
          </span>
          <button type="button" className="hs-btn" onClick={() => { setConflict(false); toast('Comparação aberta (simulada).'); }}>Comparar</button>
          <button type="button" className="hs-btn" onClick={() => { setConflict(false); setDirty(path, false); toast('Versão do disco recarregada (simulado).'); }}>Recarregar do disco</button>
          <button type="button" className="hs-btn" onClick={() => { setConflict(false); toast('Mantendo sua versão. O próximo salvamento sobrescreve com confirmação.'); }}>Manter a minha</button>
        </div>
      )}
      {findOpen && (
        <div className="flex shrink-0 items-center gap-2 border-b border-line bg-surface px-3 py-1.5">
          <input
            ref={findInput}
            className="hs-input w-64"
            placeholder="Buscar no arquivo"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') find(e.shiftKey ? -1 : 1);
              if (e.key === 'Escape') setFindOpen(false);
            }}
            aria-label="Buscar no arquivo"
          />
          <button type="button" className="hs-icon-btn" onClick={() => find(-1)} aria-label="Ocorrência anterior"><ChevronUp size={14} /></button>
          <button type="button" className="hs-icon-btn" onClick={() => find(1)} aria-label="Próxima ocorrência"><ChevronDown size={14} /></button>
          <button type="button" className="hs-icon-btn" onClick={() => setFindOpen(false)} aria-label="Fechar busca"><X size={14} /></button>
        </div>
      )}
      <div ref={host} className="min-h-0 flex-1 overflow-hidden" />
    </div>
  );
}
