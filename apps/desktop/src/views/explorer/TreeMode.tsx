import type { FileChange } from '@hs/protocol';
import { ChevronDown, ChevronRight, FileText, Folder, FolderOpen } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { FileEntry } from '../../lib/fs';
import { translate } from '../../lib/i18n';
import { useUiStore } from '../../store/ui';
import { getStatusBadgeMeta } from './ChangesMode';

export interface TreeModeProps {
  files: readonly FileEntry[];
  changesByPath: ReadonlyMap<string, FileChange>;
  selectedPath: string | null;
  onSelectFile: (path: string) => void;
  loading?: boolean;
}

interface TreeNode {
  name: string;
  path: string;
  isDir: boolean;
  children: TreeNode[];
}

function buildFileTree(entries: readonly FileEntry[]): TreeNode[] {
  const nodeByPath = new Map<string, TreeNode>();
  const roots: TreeNode[] = [];

  const getOrCreateDir = (dirPath: string): TreeNode => {
    const existing = nodeByPath.get(dirPath);
    if (existing) {
      return existing;
    }
    const lastSlash = dirPath.lastIndexOf('/');
    const name = lastSlash === -1 ? dirPath : dirPath.slice(lastSlash + 1);
    const node: TreeNode = {
      name,
      path: dirPath,
      isDir: true,
      children: [],
    };
    nodeByPath.set(dirPath, node);
    if (lastSlash === -1) {
      roots.push(node);
    } else {
      const parent = getOrCreateDir(dirPath.slice(0, lastSlash));
      parent.children.push(node);
    }
    return node;
  };

  for (const entry of entries) {
    const normalized = entry.path.replaceAll('\\', '/').replace(/^\/+|\/+$/g, '');
    if (!normalized) {
      continue;
    }
    if (entry.isDir) {
      getOrCreateDir(normalized);
      continue;
    }
    if (nodeByPath.has(normalized)) {
      continue;
    }
    const lastSlash = normalized.lastIndexOf('/');
    const name = lastSlash === -1 ? normalized : normalized.slice(lastSlash + 1);
    const fileNode: TreeNode = {
      name,
      path: normalized,
      isDir: false,
      children: [],
    };
    nodeByPath.set(normalized, fileNode);
    if (lastSlash === -1) {
      roots.push(fileNode);
    } else {
      const parent = getOrCreateDir(normalized.slice(0, lastSlash));
      parent.children.push(fileNode);
    }
  }

  const sortNodes = (nodes: TreeNode[]): TreeNode[] => {
    nodes.sort((a, b) => {
      if (a.isDir !== b.isDir) {
        return a.isDir ? -1 : 1;
      }
      return a.name.localeCompare(b.name);
    });
    for (const node of nodes) {
      if (node.isDir) {
        sortNodes(node.children);
      }
    }
    return nodes;
  };

  return sortNodes(roots);
}

export function TreeMode({
  files,
  changesByPath,
  selectedPath,
  onSelectFile,
  loading = false,
}: TreeModeProps) {
  const locale = useUiStore((s) => s.locale);
  const t = (key: string) => translate(locale, key);

  const tree = useMemo(() => buildFileTree(files), [files]);
  const [expandedDirs, setExpandedDirs] = useState<Record<string, boolean>>({});

  const isExpanded = (dirPath: string, depth: number): boolean => {
    const explicit = expandedDirs[dirPath];
    if (explicit !== undefined) {
      return explicit;
    }
    return depth === 0;
  };

  const toggleDir = (dirPath: string, depth: number) => {
    setExpandedDirs((prev) => ({
      ...prev,
      [dirPath]: !isExpanded(dirPath, depth),
    }));
  };

  const renderNode = (node: TreeNode, depth: number) => {
    const paddingLeft = 10 + depth * 14;

    if (node.isDir) {
      const open = isExpanded(node.path, depth);
      return (
        <div key={node.path}>
          <button
            type="button"
            onClick={() => toggleDir(node.path, depth)}
            aria-expanded={open}
            style={{ paddingLeft: `${paddingLeft}px` }}
            className="flex w-full items-center gap-1.5 py-1.5 pr-3 text-left text-xs text-slate-300 hover:bg-slate-900/80"
          >
            {open ? (
              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            ) : (
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
            )}
            {open ? (
              <FolderOpen className="h-3.5 w-3.5 shrink-0 text-indigo-400/80" aria-hidden="true" />
            ) : (
              <Folder className="h-3.5 w-3.5 shrink-0 text-indigo-400/80" aria-hidden="true" />
            )}
            <span className="truncate font-mono text-[11px]">{node.name}</span>
          </button>
          {open && node.children.map((child) => renderNode(child, depth + 1))}
        </div>
      );
    }

    const change = changesByPath.get(node.path);
    const badgeMeta = change ? getStatusBadgeMeta(change.kind) : null;
    const isSelected = selectedPath === node.path;

    return (
      <button
        key={node.path}
        type="button"
        onClick={() => onSelectFile(node.path)}
        style={{ paddingLeft: `${paddingLeft + 16}px` }}
        className={`flex w-full items-center justify-between gap-2 py-1.5 pr-3 text-left text-xs transition ${
          isSelected ? 'bg-indigo-500/15 text-indigo-100' : 'text-slate-300 hover:bg-slate-900/70'
        }`}
      >
        <span className="flex min-w-0 items-center gap-1.5">
          <FileText className="h-3.5 w-3.5 shrink-0 text-slate-500" aria-hidden="true" />
          <span className="truncate font-mono text-[11px]" title={node.path}>
            {node.name}
          </span>
        </span>
        {badgeMeta && (
          <span
            className={`inline-flex h-4 w-4 shrink-0 items-center justify-center rounded font-mono text-[10px] font-semibold ring-1 ${badgeMeta.className}`}
          >
            {badgeMeta.badge}
          </span>
        )}
      </button>
    );
  };

  if (loading) {
    return <div className="p-4 text-xs text-slate-400">{t('explorer.loadingFiles')}</div>;
  }

  if (tree.length === 0) {
    return <div className="p-4 text-xs text-slate-400">{t('explorer.noFiles')}</div>;
  }

  return (
    <div data-testid="tree-mode" className="py-1">
      {tree.map((node) => renderNode(node, 0))}
    </div>
  );
}
