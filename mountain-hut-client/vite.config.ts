import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'
import tailwindcss from '@tailwindcss/vite'
import { configDefaults } from 'vitest/config'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  cacheDir: process.env.E2E_VITE_CACHE_DIR ?? "node_modules/.vite",
  server: {
    proxy: {
      "/api": process.env.E2E_BACKEND_URL ?? "http://localhost:3000",
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
    include: ['tests/unit/**/*.test.{ts,tsx}', 'tests/integration/**/*.test.{ts,tsx}'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'lcov'],
      // Also count the files that no test loads, otherwise they are missing from the report
      include: ['src/**/*.{ts,tsx}'],
    },
    exclude: [...configDefaults.exclude, 'tests/e2e/**'],
  },
})
