import request from 'supertest'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '../data.js'

vi.mock('baileys', async () => {
  const { EventEmitter } = await import('node:events')
  return {
    useSqliteAuthState: async () => ({ state: {}, saveCreds: async () => {}, close: () => {} }),
    default: () => {
      const ev = new EventEmitter()
      return { ev, connect: async () => { ev.emit('connection.update', { qr: 'test-qr' }) }, end: async () => {} }
    },
  }
})

let app: typeof import('../index.js').app
let db: Database
let owner: string
let kitchen: string

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('DEMO_DATABASE_PATH', ':memory:')
  vi.stubEnv('ENABLE_DEMO', 'true')
  vi.stubEnv('OTP_PROVIDER', 'mock')
  vi.stubEnv('ENABLE_MOCK_OTP', 'true')
  vi.stubEnv('WHATSAPP_SESSION_DIR', process.cwd())
  db = (await import('../data.js')).db
  app = (await import('../index.js')).app
  const signIn = async (email: string) => `Bearer ${(await request(app).post('/api/auth/login').send({ email, password: 'EmberOakDemo!' }).expect(200)).body.token}`
  owner = await signIn('owner@emberoak.demo')
  kitchen = await signIn('kitchen@emberoak.demo')
}, 30_000)

afterAll(async () => { await db?.close(); vi.unstubAllEnvs() })

it('restricts WhatsApp connection details to an authenticated owner', async () => {
  await request(app).get('/api/owner/whatsapp').expect(401)
  await request(app).get('/api/owner/whatsapp').set('Authorization', kitchen).expect(403)
  const result = await request(app).get('/api/owner/whatsapp').set('Authorization', owner).expect(200)
  expect(result.body).toEqual({ status: 'disconnected', qr: null })
  expect(result.headers['cache-control']).toContain('no-store')
})

it('returns a pairing QR only after an owner starts a connection', async () => {
  await request(app).post('/api/owner/whatsapp/connect').set('Authorization', kitchen).expect(403)
  await request(app).post('/api/owner/whatsapp/connect').set('Authorization', owner).expect(202)
  const result = await request(app).get('/api/owner/whatsapp').set('Authorization', owner).expect(200)
  expect(result.body.status).toBe('qr')
  expect(result.body.qr).toMatch(/^data:image\/png;base64,/)
})
