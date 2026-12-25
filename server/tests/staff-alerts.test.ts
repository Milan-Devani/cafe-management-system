import { randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '../data.js'

let app: typeof import('../index.js').app
let db: Database
let owner: string
let kitchen: string
let guest: string
let qr: string
let sessionId: string
let requestTypes: { id: string; name: string }[]

beforeAll(async () => {
  vi.stubEnv('NODE_ENV', 'test')
  vi.stubEnv('DATABASE_URL', '')
  vi.stubEnv('DEMO_DATABASE_PATH', ':memory:')
  vi.stubEnv('ENABLE_DEMO', 'true')
  vi.stubEnv('OTP_PROVIDER', 'mock')
  vi.stubEnv('ENABLE_MOCK_OTP', 'true')
  vi.stubEnv('MOCK_OTP_CODE', '0000')
  db = (await import('../data.js')).db
  app = (await import('../index.js')).app
  const signIn = async (email: string) => `Bearer ${(await request(app).post('/api/auth/login').send({ email, password: 'EmberOakDemo!' }).expect(200)).body.token}`
  owner = await signIn('owner@emberoak.demo')
  kitchen = await signIn('kitchen@emberoak.demo')
  const tables = await request(app).get('/api/owner/tables').set('Authorization', owner).expect(200)
  const table = tables.body.find((row: { status: string }) => row.status === 'available')
  qr = table.qrToken
  const seat = await request(app).post(`/api/owner/tables/${table.id}/seat`).set('Authorization', owner).send({ guests: 1 }).expect(201)
  sessionId = seat.body.session.id
  const menu = await request(app).get(`/api/public/menu?qr=${qr}`).expect(200)
  requestTypes = menu.body.serviceTypes
  const challenge = await request(app).post('/api/auth/otp/request').send({ qr, phone: '+919101006789', name: 'Test Guest' }).expect(201)
  const verified = await request(app).post('/api/auth/otp/verify').send({ challengeId: challenge.body.challengeId, code: '0000' }).expect(200)
  guest = `Bearer ${verified.body.token}`
  const item = menu.body.items.find((row: { available: boolean }) => row.available)
  const order = await request(app).post('/api/customer/orders').set('Authorization', guest)
    .send({ qr, idempotencyKey: randomUUID(), items: [{ itemId: item.id, quantity: 1 }] }).expect(201)
  const tickets = await request(app).get('/api/kitchen/orders').set('Authorization', kitchen).expect(200)
  const ticket = tickets.body.find((row: { id: string }) => row.id === order.body.id)
  expect(ticket.items[0].imageUrl).toBe(item.imageUrl ?? null)
}, 30_000)

afterAll(async () => { await db?.close(); vi.unstubAllEnvs() })

it('shows requests to owner and kitchen, and persists approve and decline once', async () => {
  await request(app).get('/api/staff/alerts').expect(401)
  await request(app).get('/api/staff/alerts').set('Authorization', guest).expect(403)
  const first = await request(app).post('/api/customer/requests').set('Authorization', guest).send({ qr, typeId: requestTypes[0].id }).expect(201)
  const second = await request(app).post('/api/customer/requests').set('Authorization', guest).send({ qr, typeId: requestTypes[1].id }).expect(201)
  for (const role of [owner, kitchen]) {
    const alerts = await request(app).get('/api/staff/alerts').set('Authorization', role).expect(200)
    expect(alerts.body.requests.map((item: { id: string }) => item.id)).toEqual(expect.arrayContaining([first.body.id, second.body.id]))
    expect(JSON.stringify(alerts.body)).not.toContain('+919101006789')
  }
  await request(app).patch(`/api/staff/alerts/request/${first.body.id}`).set('Authorization', kitchen).send({ decision: 'approve' }).expect(200)
  await request(app).patch(`/api/staff/alerts/request/${first.body.id}`).set('Authorization', owner).send({ decision: 'decline' }).expect(409)
  await request(app).patch(`/api/staff/alerts/request/${second.body.id}`).set('Authorization', owner).send({ decision: 'decline' }).expect(200)
  const rows = await db.query<{ status: string }>('select status from service_requests where id=$1', [second.body.id])
  expect(rows.rows[0].status).toBe('declined')
  const remaining = await request(app).get('/api/staff/alerts').set('Authorization', owner).expect(200)
  expect(remaining.body.requests.some((item: { id: string }) => [first.body.id, second.body.id].includes(item.id))).toBe(false)
})

it('handles bill alerts without recording payment and allows another request after a decline', async () => {
  await request(app).post('/api/customer/bill').set('Authorization', guest).send({ qr }).expect(200)
  const alerts = await request(app).get('/api/staff/alerts').set('Authorization', kitchen).expect(200)
  const bill = alerts.body.bills.find((item: { id: string }) => item.id === sessionId)
  expect(bill).toBeDefined()
  await request(app).patch(`/api/staff/alerts/bill/${sessionId}`).set('Authorization', kitchen).send({ decision: 'decline', createdAt: bill.createdAt }).expect(200)
  const payments = await db.query('select id from payments where table_session_id=$1', [sessionId])
  expect(payments.rows).toHaveLength(0)
  await request(app).post('/api/customer/bill').set('Authorization', guest).send({ qr }).expect(200)
  const next = await request(app).get('/api/staff/alerts').set('Authorization', owner).expect(200)
  const updated = next.body.bills.find((item: { id: string }) => item.id === sessionId)
  expect(updated).toBeDefined()
  await request(app).patch(`/api/staff/alerts/bill/${sessionId}`).set('Authorization', owner).send({ decision: 'approve', createdAt: updated.createdAt }).expect(200)
  await request(app).patch(`/api/staff/alerts/bill/${sessionId}`).set('Authorization', kitchen).send({ decision: 'decline', createdAt: updated.createdAt }).expect(409)
  const last = await request(app).get('/api/staff/alerts').set('Authorization', kitchen).expect(200)
  expect(last.body.bills.some((item: { id: string }) => item.id === sessionId)).toBe(false)
})
