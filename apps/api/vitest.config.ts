import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    globals: true,
    environment: 'node',
    include: ['src/**/__tests__/**/*.test.ts'],
    coverage: {
      provider: 'v8',
      include: ['src/services/circleScore/**'],
      exclude: ['src/services/circleScore/__tests__/**'],
    },
  },
});
