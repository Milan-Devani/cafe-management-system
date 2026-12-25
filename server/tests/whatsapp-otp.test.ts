import request from 'supertest'
import { randomUUID } from 'node:crypto'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '../data.js'

const sender = vi.hoisted(() => vi.fn(async (_cafe: string, _phone: string, _text: string) => 'sent'))
vi.mock('../whatsapp-link.js', async () => {
  const { Router } = await import('express')
  return { whatsappLink: Router(), sendWhatsapp: sender, whatsappConnected: () => true,
    connectedWhatsappCafes: () => ['11111111-1111-4111-8111-111111111111'],
    restoreWhatsappLinks: async () => {}, closeWhatsappLinks: async () => {} }
})

let db: Database
let app: typeof import('../index.js').app
let qr: string
let owner: string
let sessionId: string

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('DEMO_DATABASE_PATH', ':memory:')
  vi.stubEnv('ENABLE_DEMO', 'true')
  vi.stubEnv('OTP_PROVIDER', 'baileys')
  vi.stubEnv('WHATSAPP_OTP_SECRET', 'testing-only-secret-at-least-32-characters')
  vi.stubEnv('WHATSAPP_SESSION_DIR', '/tmp/unused-whatsapp-session')
  db = (await import('../data.js')).db
  app = (await import('../index.js')).app
  const login = await request(app).post('/api/auth/login').send({ email: 'owner@emberoak.demo', password: 'EmberOakDemo!' }).expect(200)
  const authorization = `Bearer ${login.body.token}`
  owner = authorization
  const floor = await request(app).get('/api/owner/tables').set('Authorization', authorization).expect(200)
  const table = floor.body.find((row: { status: string }) => row.status === 'available')
  const seat = await request(app).post(`/api/owner/tables/${table.id}/seat`).set('Authorization', authorization).send({ guests: 1 }).expect(201)
  sessionId = seat.body.session.id
  qr = table.qrToken
}, 30_000)

afterAll(async () => { await db?.close(); vi.unstubAllEnvs() })

it('sends a generated OTP, rejects an incorrect code, and consumes the correct code once', async () => {
  const challenge = await request(app).post('/api/auth/otp/request').send({ qr, phone: '+919101001199', name: 'Test Guest' }).expect(201)
  expect(challenge.body).not.toHaveProperty('code')
  const message = sender.mock.calls.at(-1)?.[2] || ''
  const code = /\b\d{6}\b/.exec(message)?.[0]
  expect(code).toBeDefined()
  await request(app).post('/api/auth/otp/verify').send({ challengeId: challenge.body.challengeId, code: code === '999999' ? '000000' : '999999' }).expect(400)
  await request(app).post('/api/auth/otp/verify').send({ challengeId: challenge.body.challengeId, code }).expect(200)
  await request(app).post('/api/auth/otp/verify').send({ challengeId: challenge.body.challengeId, code }).expect(410)
})

it('fails closed if WhatsApp cannot send the code', async () => {
  sender.mockRejectedValueOnce(new Error('offline'))
  await request(app).post('/api/auth/otp/request').send({ qr, phone: '+919101001198', name: 'Test Guest' }).expect(503)
  const row = await db.query<{ consumed: boolean }>('select consumed_at is not null consumed from otp_challenges where phone=$1', ['+919101001198'])
  expect(row.rows[0].consumed).toBe(true)
})

it('sends one receipt with updated points only after a fully paid order', async () => {
  const since = new Date(Date.now() - 1000).toISOString()
  const challenge = await request(app).post('/api/auth/otp/request').send({ qr, phone: '+919101001197', name: 'Receipt Guest' }).expect(201)
  const code = /\b\d{6}\b/.exec(sender.mock.calls.at(-1)?.[2] || '')?.[0]
  const guest = await request(app).post('/api/auth/otp/verify').send({ challengeId: challenge.body.challengeId, code }).expect(200)
  const menu = await request(app).get(`/api/public/menu?qr=${qr}`).expect(200)
  const item = menu.body.items.find((row: { available: boolean }) => row.available)
  const order = await request(app).post('/api/customer/orders').set('Authorization', `Bearer ${guest.body.token}`)
    .send({ qr, idempotencyKey: randomUUID(), items: [{ itemId: item.id, quantity: 1 }] }).expect(201)
  const kitchenLogin = await request(app).post('/api/auth/login').send({ email: 'kitchen@emberoak.demo', password: 'EmberOakDemo!' }).expect(200)
  for (const status of ['accepted', 'preparing', 'ready']) {
    await request(app).patch(`/api/kitchen/orders/${order.body.id}`).set('Authorization', `Bearer ${kitchenLogin.body.token}`).send({ status }).expect(200)
  }
  await request(app).patch(`/api/owner/orders/${order.body.id}`).set('Authorization', owner).send({ status: 'served' }).expect(200)
  await request(app).post(`/api/owner/sessions/${sessionId}/payment`).set('Authorization', owner).send({ idempotencyKey: randomUUID(), method: 'cash' }).expect(201)
  sender.mockClear()
  const { processWhatsappReceipts } = await import('../whatsapp-receipts.js')
  await processWhatsappReceipts(since)
  await processWhatsappReceipts(since)
  expect(sender).toHaveBeenCalledTimes(1)
  expect(sender.mock.calls[0][2]).toContain('Your reward points:')
  expect(sender.mock.calls[0][2]).toContain('Total paid:')
})

it('sends linked WhatsApp campaigns only to eligible customers who opted in', async () => {
  const cafeId = '11111111-1111-4111-8111-111111111111'
  await db.query('update customers set marketing_consent=false')
  await db.query(`update cafe_settings set settings=settings||'{"reactivationEnabled":true}'::jsonb where cafe_id=$1`, [cafeId])
  await db.query(`insert into campaigns(cafe_id,name,template_name,status,inactivity_days,baileys_message)
    values($1,'Test offer','test_offer','active',30,'An offer for you')`, [cafeId])
  await db.query(`insert into customers(cafe_id,name,phone,marketing_consent,visits,last_visit_at)
    values($1,'Opted in','+919101001196',true,3,now()-interval '40 days'),
          ($1,'Not opted in','+919101001195',false,3,now()-interval '40 days')`, [cafeId])
  sender.mockClear()
  const { runLinkedReactivation } = await import('../reactivation.js')
  expect(await runLinkedReactivation()).toMatchObject({ sent: 1 })
  await runLinkedReactivation()
  expect(sender).toHaveBeenCalledTimes(1)
  expect(sender.mock.calls[0][1]).toBe('+919101001196')
  expect(sender.mock.calls[0][2]).toBe('An offer for you')
})
