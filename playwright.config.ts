import { defineConfig } from '@playwright/test'

const frontend = 'http://localhost:5193'
export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.e2e.ts',
  workers: 1,
  timeout: 90_000,
  expect: { timeout: 12_000 },
  use: { baseURL: frontend, trace: 'retain-on-failure', actionTimeout: 10_000 },
  webServer: [
    { command: 'npm run start', url: 'http://localhost:5100/api/health', timeout: 90_000,
      env: { NODE_ENV: 'development', PORT: '5100', FRONTEND_URL: frontend, DEMO_DATABASE_PATH: ':memory:',
        ENABLE_DEMO: 'true', DATABASE_URL: '', OTP_PROVIDER: 'mock', ENABLE_MOCK_OTP: 'true', MOCK_OTP_CODE: '0000', REDIS_URL: '',
        WHATSAPP_SESSION_DIR: '', WHATSAPP_RECEIPTS_ENABLED: 'false', WHATSAPP_CAMPAIGN_PROVIDER: '' } },
    { command: 'npm run dev:web -- --port 5193 --strictPort', url: frontend, timeout: 60_000, env: { CAFE_API_PORT: '5100', VITE_API_ORIGIN: '' } },
  ],
})
