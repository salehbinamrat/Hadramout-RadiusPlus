import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('../src', import.meta.url)) } },
  test: { include: ['tests/subscriber-payment.mariadb.lab.ts', 'tests/optional-email.mariadb.lab.ts'], fileParallelism: false, testTimeout: 15000 },
});
