import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: { include: ['test/local-evm/*.evm.ts'], environment: 'node', testTimeout: 120_000, hookTimeout: 60_000 },
});
