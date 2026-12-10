import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import request from 'supertest'
import type { Database } from '../server/data.js'

let app: typeof import('../server/index.js').app
let db: Database

beforeAll(async () => {
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('DEMO_DATABASE_PATH', ':memory:')
  vi.stubEnv('ENABLE_DEMO', 'true')
  vi.stubEnv('ENABLE_MOCK_OTP', 'true')
  vi.stubEnv('OTP_PROVIDER', 'mock')
  db = (await import('../server/data.js')).db
  app = (await import('../server/index.js')).app
}, 30_000)

afterAll(async () => {
  await db?.close()
  vi.unstubAllEnvs()
})

it('limits kitchen accounts to permitted data and revokes a staff session at sign-out', async () => {
  await request(app).get('/api/owner/customers').expect(401)
  const signIn = await request(app).post('/api/auth/login').send({ email: 'kitchen@emberoak.demo', password: 'EmberOakDemo!' }).expect(200)
  const authorization = `Bearer ${signIn.body.token}`
  await request(app).get('/api/kitchen/orders').set('Authorization', authorization).expect(200)
  await request(app).get('/api/owner/customers').set('Authorization', authorization).expect(403)
  await request(app).post('/api/auth/logout').set('Authorization', authorization).expect(204)
  await request(app).get('/api/kitchen/orders').set('Authorization', authorization).expect(401)
})

it('shows the public menu without credentials and rejects unknown table codes', async () => {
  const reply = await request(app).get('/api/public/menu').expect(200)
  expect(reply.body.items.length).toBeGreaterThan(0)
  expect(reply.body.table).toBeNull()
  await request(app).get('/api/public/menu?qr=does-not-match-any-table').expect(404)
})

it('returns persisted sales, cost and payment data to the owner', async () => {
  const signIn = await request(app).post('/api/auth/login').send({ email: 'owner@emberoak.demo', password: 'EmberOakDemo!' }).expect(200)
  const report = await request(app).get('/api/owner/reports?days=7')
    .set('Authorization', `Bearer ${signIn.body.token}`).expect(200)
  expect(report.body.revenueTrend).toHaveLength(7)
  expect(report.body.revenueTrend.some((entry: { revenue: number }) => entry.revenue > 0)).toBe(true)
  expect(report.body.costs).toHaveProperty('expenses')
  expect(report.body.paymentMethods.length).toBeGreaterThan(0)
})
