import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // JS DOM initialization and process-tree tests compete on Windows CI runners.
    maxWorkers: 4,
    projects: ['packages/*', 'apps/*', 'tools/*'],
  },
});
