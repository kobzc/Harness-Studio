import { spawn } from 'node:child_process';
import { join } from 'node:path';

function spawnTaskkill(command: string, pid: number): Promise<'done' | 'enoent'> {
  return new Promise((resolve) => {
    const killer = spawn(command, ['/PID', String(pid), '/T', '/F'], {
      stdio: 'ignore',
      windowsHide: true,
    });

    let settled = false;
    killer.once('error', (err: NodeJS.ErrnoException) => {
      if (settled) {
        return;
      }
      settled = true;
      resolve(err.code === 'ENOENT' ? 'enoent' : 'done');
    });

    killer.once('close', () => {
      if (settled) {
        return;
      }
      settled = true;
      resolve('done');
    });
  });
}

/**
 * Terminates a process and its entire descendant tree without using a shell.
 * Resolves gracefully if the PID has already exited or is invalid.
 */
export async function killTree(pid: number): Promise<void> {
  if (!Number.isInteger(pid) || pid <= 0) {
    return;
  }

  if (process.platform === 'win32') {
    const status = await spawnTaskkill('taskkill', pid);
    if (status === 'enoent') {
      const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:\\Windows';
      await spawnTaskkill(join(systemRoot, 'System32', 'taskkill.exe'), pid);
    }
    return;
  }

  try {
    process.kill(-pid, 'SIGKILL');
    return;
  } catch {
    // Fall back to direct PID kill if process is not a process-group leader.
  }

  try {
    process.kill(pid, 'SIGKILL');
  } catch {
    // Already exited (ESRCH) or inaccessible; treat teardown as complete.
  }
}
