import type { FileChange } from '@hs/protocol';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useUiStore } from '../../store/ui';
import { ChangesMode } from './ChangesMode';

describe('ChangesMode', () => {
  beforeEach(() => {
    useUiStore.getState().reset();
  });

  it('renders ? badge for untracked, status badges for M/A/D/R, binary indicator, and — agent badge (A5)', async () => {
    const user = userEvent.setup();
    const onSelect = vi.fn();

    const changes: FileChange[] = [
      {
        path: 'docs/notes.md',
        kind: 'untracked',
        added: 12,
        removed: 0,
        lastAgent: null,
      },
      {
        path: 'packages/core/src/index.ts',
        kind: 'modified',
        added: 5,
        removed: 2,
      },
      {
        path: 'apps/desktop/src/new.tsx',
        kind: 'added',
        added: 40,
        removed: 0,
        lastAgent: 'codex',
      },
      {
        path: 'legacy/old.ts',
        kind: 'deleted',
        added: 0,
        removed: 18,
      },
      {
        path: 'assets/logo.png',
        origPath: 'assets/old-logo.png',
        kind: 'renamed',
        added: null,
        removed: null,
      },
    ];

    render(<ChangesMode changes={changes} selectedPath={null} onSelect={onSelect} />);

    // Untracked row shows '?' badge and '—' agent badge
    const untrackedRow = screen.getByTestId('change-item-docs/notes.md');
    expect(within(untrackedRow).getByTestId('status-badge-untracked')).toHaveTextContent('?');
    expect(within(untrackedRow).getByTestId('agent-badge')).toHaveTextContent('—');

    // Modified row shows 'M', +5/-2, and '—' agent badge when lastAgent is omitted
    const modifiedRow = screen.getByTestId('change-item-packages/core/src/index.ts');
    expect(within(modifiedRow).getByTestId('status-badge-modified')).toHaveTextContent('M');
    expect(within(modifiedRow).getByText('+5')).toBeInTheDocument();
    expect(within(modifiedRow).getByText('-2')).toBeInTheDocument();
    expect(within(modifiedRow).getByTestId('agent-badge')).toHaveTextContent('—');

    // Added row shows 'A' and agent label when provided
    const addedRow = screen.getByTestId('change-item-apps/desktop/src/new.tsx');
    expect(within(addedRow).getByTestId('status-badge-added')).toHaveTextContent('A');
    expect(within(addedRow).getByTestId('agent-badge')).toHaveTextContent(/codex/i);

    // Deleted row shows 'D'
    const deletedRow = screen.getByTestId('change-item-legacy/old.ts');
    expect(within(deletedRow).getByTestId('status-badge-deleted')).toHaveTextContent('D');

    // Renamed binary row shows 'R', origPath -> path, and 'bin'
    const renamedRow = screen.getByTestId('change-item-assets/logo.png');
    expect(within(renamedRow).getByTestId('status-badge-renamed')).toHaveTextContent('R');
    expect(within(renamedRow).getByText(/assets\/old-logo\.png/i)).toBeInTheDocument();
    expect(within(renamedRow).getByText('bin')).toBeInTheDocument();

    // Clicking a row invokes onSelect with the FileChange
    await user.click(untrackedRow);
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(changes[0]);
  });
});
