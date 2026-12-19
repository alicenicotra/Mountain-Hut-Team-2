import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    globals: true,
    include: ['tests/unit/**/*.test.ts', 'tests/integration/**/*.test.ts'],
    // Fake values for tests only: config.ts requires them and CI has no .env
    env: {
      SESSION_SECRET: 'test-only-secret-not-used-anywhere-else',
      SESSION_SALT: 'test-only-salt-1',
    },
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Also count the files that no test loads, otherwise they are missing from the report
      include: ['src/**/*.ts'],
      exclude: ['src/db/seed.ts'], // script with the demo data, not part of the app
    },
  },
})
