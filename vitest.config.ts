import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['shared/**/*.test.ts', 'test/**/*.test.ts'], testTimeout: 60000, hookTimeout: 30000 } });
