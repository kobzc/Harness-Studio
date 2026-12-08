import { HighlightStyle, syntaxHighlighting } from '@codemirror/language';
import type { Extension } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { tags } from '@lezer/highlight';

/**
 * Single CodeMirror theme built on CSS variables (ADR-0015 §4). Switching the theme only changes
 * the variables on <html>, so editors are never reconfigured or recreated.
 */
const editorTheme = EditorView.theme({
  '&': {
    height: '100%',
    fontSize: '12px',
    backgroundColor: 'var(--ed-bg)',
    color: 'var(--ed-fg)',
  },
  '&.cm-focused': {
    outline: 'none',
  },
  '.cm-scroller': {
    overflow: 'auto',
    fontFamily: 'var(--font-code-stack)',
    lineHeight: '1.55',
  },
  '.cm-content': {
    caretColor: 'var(--ed-cursor)',
  },
  '.cm-gutters': {
    backgroundColor: 'var(--ed-bg)',
    color: 'var(--ed-gutter)',
    borderRight: '1px solid var(--line)',
  },
  '.cm-activeLine': {
    backgroundColor: 'var(--ed-active-line)',
  },
  '.cm-activeLineGutter': {
    backgroundColor: 'var(--ed-active-line)',
    color: 'var(--fg)',
  },
  '.cm-selectionBackground, &.cm-focused .cm-selectionBackground, .cm-content ::selection': {
    backgroundColor: 'var(--ed-selection)',
  },
  '.cm-cursor, .cm-dropCursor': {
    borderLeftColor: 'var(--ed-cursor)',
    borderLeftWidth: '2px',
  },
  // @codemirror/merge change markers. Selectors mirror the merge base theme (`&.cm-merge-a …`,
  // `&light.cm-merge-a …`) so they have the same specificity and win by mount order; `background`
  // (shorthand) replaces its light-only gradient underlines, which would otherwise show in dark
  // themes (this theme is not flagged dark, so CodeMirror applies the `&light` rules).
  '&.cm-merge-a .cm-changedLine, .cm-deletedChunk': {
    backgroundColor: 'var(--crit-soft)',
  },
  '&.cm-merge-b .cm-changedLine, .cm-inlineChangedLine': {
    backgroundColor: 'var(--ok-soft)',
  },
  '&.cm-merge-a .cm-changedText, .cm-deletedChunk .cm-deletedText': {
    background: 'linear-gradient(var(--crit), var(--crit)) bottom / 100% 2px no-repeat',
  },
  '&.cm-merge-b .cm-changedText': {
    background: 'linear-gradient(var(--ok), var(--ok)) bottom / 100% 2px no-repeat',
  },
  '&.cm-merge-b .cm-deletedText': {
    background: 'var(--crit-soft)',
  },
  '&.cm-merge-a .cm-changedLineGutter, .cm-deletedLineGutter': {
    background: 'var(--crit)',
  },
  '&.cm-merge-b .cm-changedLineGutter': {
    background: 'var(--ok)',
  },
  '.cm-collapsedLines': {
    color: 'var(--muted)',
    background: 'var(--surface)',
  },
});

const highlightStyle = HighlightStyle.define([
  {
    tag: [tags.keyword, tags.controlKeyword, tags.moduleKeyword, tags.operatorKeyword],
    color: 'var(--syn-keyword)',
  },
  { tag: [tags.string, tags.special(tags.string)], color: 'var(--syn-string)' },
  {
    tag: [tags.number, tags.bool, tags.null, tags.atom, tags.constant(tags.variableName)],
    color: 'var(--syn-number)',
  },
  {
    tag: [tags.operator, tags.punctuation, tags.bracket, tags.separator],
    color: 'var(--syn-operator)',
  },
  { tag: [tags.variableName, tags.definition(tags.variableName)], color: 'var(--syn-variable)' },
  { tag: [tags.self, tags.regexp, tags.escape], color: 'var(--syn-special)' },
  {
    tag: [tags.function(tags.variableName), tags.function(tags.propertyName)],
    color: 'var(--syn-function)',
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--syn-type)' },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment],
    color: 'var(--syn-comment)',
    fontStyle: 'italic',
  },
  { tag: [tags.propertyName, tags.attributeName], color: 'var(--syn-property)' },
  { tag: tags.heading, color: 'var(--syn-function)', fontWeight: '700' },
  { tag: [tags.link, tags.url], color: 'var(--syn-type)', textDecoration: 'underline' },
]);

export const hsEditorTheme: Extension = [editorTheme, syntaxHighlighting(highlightStyle)];
