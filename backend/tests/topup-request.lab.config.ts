import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  test: { include: ['tests/topup-request.mariadb.lab.ts', 'tests/legacy-ledger.mariadb.lab.ts', 'tests/single-invoice.mariadb.lab.ts'], fileParallelism: false, testTimeout: 30_000, hookTimeout: 30_000 },
});
