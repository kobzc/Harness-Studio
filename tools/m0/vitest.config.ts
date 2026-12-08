import { defineProject } from 'vitest/config';

export default defineProject({
  test: {
    // The statusline collector has a 300 ms wall-clock budget, including Node startup.
    // Measure it away from the parallel renderer and subprocess suites.
    fileParallelism: false,
    sequence: { groupOrder: 1 },
    execArgv: ['--disable-warning=ExperimentalWarning'],
  },
});
