import { createHmac, randomInt, scryptSync, timingSafeEqual } from 'node:crypto'
import { Router, type Request, type Response } from 'express'
import { z } from 'zod'
import { authClient, demo, mockOtp, otpCode, whatsappOtp } from './config.js'
import { db } from './data.js'
import { mutate, revokeSockets } from './events.js'
import { fail, hash, json, one, phone, qrText, rateLimit, token, uuid } from './http.js'
import { activeSession, getCafe, getPublicCafe, getQr, type Customer } from './queries.js'
import { canUseChannel, directChannel, slugInput } from './fulfillment-data.js'

export interface Staff {
  kind: 'staff'
  id: string
  cafeId: string
  name: string
  email: string
  role: string
  tokenHash: string
}
export interface Guest {
  kind: 'guest'
  id: string
  cafeId: string
  sessionId: string
  tokenHash: string
}
export type Principal = Staff | Guest

interface StaffRow {
  id: string
  cafe_id: string
  name: string
  email: string
  role: string
  password_hash?: string
}

const permissions: Record<string, readonly string[]> = {
  dashboard: ['owner', 'manager'],
  floor: ['owner', 'manager', 'waiter', 'cashier'],
  kitchen: ['owner', 'manager', 'kitchen', 'chef', 'kitchen_staff'],
  menuRead: ['owner', 'manager', 'kitchen', 'chef', 'inventory', 'inventory_staff', 'waiter', 'cashier'],
  menuWrite: ['owner', 'manager'],
  inventoryRead: ['owner', 'manager', 'inventory', 'inventory_staff', 'kitchen', 'chef', 'kitchen_staff'],
  inventoryWrite: ['owner', 'manager', 'inventory', 'inventory_staff'],
  payment: ['owner', 'manager', 'cashier'],
  finance: ['owner', 'manager', 'accountant'],
  customers: ['owner', 'manager'],
  marketing: ['owner', 'manager', 'marketing', 'marketing_staff'],
  delivery: ['owner', 'manager', 'delivery', 'delivery_staff'],
  admin: ['owner'],
}
export type Capability = keyof typeof permissions

export function allowed(role: string, capability: Capability) {
  return permissions[capability]?.includes(role) ?? false
}

function staffPrincipal(row: StaffRow, tokenHash: string): Staff {
  return { kind: 'staff', id: row.id, cafeId: row.cafe_id, name: row.name, email: row.email, role: row.role, tokenHash }
}

export async function authenticateToken(credential: string): Promise<Principal | undefined> {
  if (!/^(staff|guest)\.[A-Za-z0-9_-]{43}$/.test(credential)) return undefined
  const tokenHash = hash(credential)
  if (credential.startsWith('staff.')) {
    const row = await one<StaffRow>(db, `select m.id,m.cafe_id,m.name,m.email,m.role from staff_sessions s
      join cafe_memberships m on (m.cafe_id,m.id)=(s.cafe_id,s.staff_id)
      where s.token_hash=$1 and s.expires_at>now() and m.active`, [tokenHash])
    return row ? staffPrincipal(row, tokenHash) : undefined
  }
  const row = await one<{ customer_id: string; cafe_id: string; table_session_id: string }>(db,
    'select customer_id,cafe_id,table_session_id from customer_sessions where token_hash=$1 and expires_at>now()', [tokenHash])
  return row ? { kind: 'guest', id: row.customer_id, cafeId: row.cafe_id, sessionId: row.table_session_id, tokenHash } : undefined
}

export async function principal(req: Request) {
  const credential = req.get('Authorization')?.match(/^Bearer ([A-Za-z0-9_.-]{40,80})$/i)?.[1]
  const result = credential && await authenticateToken(credential)
  if (!result) fail(401, 'AUTH_REQUIRED', 'Sign in to continue.')
  return result
}

export async function getStaff(req: Request, permission?: Capability) {
  const result = await principal(req)
  if (result.kind !== 'staff' || (permission && !allowed(result.role, permission))) fail(403, 'FORBIDDEN', 'You do not have permission to do this.')
  return result
}

export async function getGuest(req: Request) {
  const result = await principal(req)
  if (result.kind !== 'guest') fail(403, 'FORBIDDEN', 'Verify your phone to continue.')
  return result
}

function safeUser(staff: Staff) {
  const { id, name, email, role } = staff
  return { id, name, email, role }
}

const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(256),
  cafe: z.string().max(100).optional(),
})

function checkPassword(password: string, encoded?: string) {
  const [salt, expected] = (encoded || '').split(':')
  const haveHash = /^[a-f0-9]{32}$/i.test(salt || '') && /^[a-f0-9]{128}$/i.test(expected || '')
  const computed = scryptSync(password, Buffer.from(haveHash ? salt : '00000000000000000000000000000000', 'hex'), 64)
  return haveHash && timingSafeEqual(computed, Buffer.from(expected, 'hex'))
}

export const auth = Router()
auth.post('/login', rateLimit(20, 15 * 60_000), async (req, res) => {
  const { email, password, cafe } = loginSchema.parse(req.body)
  let row: StaffRow | undefined
  if (demo) {
    row = await one<StaffRow>(db, `select m.id,m.cafe_id,m.name,m.email,m.role,m.password_hash
      from cafe_memberships m join cafes c on c.id=m.cafe_id
      where lower(m.email)=$1 and m.active and ($2::text is null or c.slug=$2) order by m.created_at limit 1`, [email, cafe || null])
    if (!checkPassword(password, row?.password_hash)) row = undefined
  } else {
    const client = authClient()
    if (!client) fail(503, 'AUTH_UNAVAILABLE', 'Staff sign-in is temporarily unavailable.')
    const { data, error } = await client.auth.signInWithPassword({ email, password })
    if (!error && data.user) row = await one<StaffRow>(db, `select m.id,m.cafe_id,m.name,m.email,m.role
      from cafe_memberships m join cafes c on c.id=m.cafe_id
      where m.user_id=$1 and m.active and ($2::text is null or c.slug=$2) order by m.created_at limit 1`, [data.user.id, cafe || null])
  }
  if (!row) fail(401, 'LOGIN_FAILED', 'Check your email and password and try again.')
  const credential = `staff.${token()}`
  const staff = staffPrincipal(row, hash(credential))
  await db.query(`insert into staff_sessions (cafe_id,staff_id,token_hash,expires_at) values ($1,$2,$3,now()+interval '12 hours')`, [
    staff.cafeId, staff.id, staff.tokenHash,
  ])
  res.json({ token: credential, user: safeUser(staff), cafe: json(await getCafe(db, staff.cafeId)) })
})

auth.get('/session', async (req, res) => {
  const staff = await getStaff(req)
  res.json({ user: safeUser(staff), cafe: json(await getCafe(db, staff.cafeId)) })
})

auth.post('/logout', async (req, res) => {
  const current = await principal(req)
  if (current.kind === 'staff') {
    await db.query('delete from staff_sessions where cafe_id=$1 and staff_id=$2 and token_hash=$3', [
      current.cafeId, current.id, current.tokenHash,
    ])
  } else {
    await db.query('delete from customer_sessions where cafe_id=$1 and customer_id=$2 and token_hash=$3', [
      current.cafeId, current.id, current.tokenHash,
    ])
  }
  revokeSockets(current.tokenHash)
  res.status(204).end()
})

const requestSchema = z.object({
  qr: qrText.optional(),
  channel: directChannel.optional(),
  cafe: slugInput.optional(),
  name: z.string().trim().min(2).max(100),
  phone,
  email: z.string().trim().email().max(254).or(z.literal('')).optional(),
  marketingConsent: z.boolean().default(false),
}).refine((input) => Boolean(input.qr) !== Boolean(input.channel && input.cafe),'Select a table, pickup or delivery.')
const otpOptions = { expiresIn: 300, resendIn: 45, digits: mockOtp ? 4 : 6, demo: mockOtp, channel: whatsappOtp ? 'whatsapp' : 'sms' }
function whatsappCodeHash(challengeId: string, code: string) {
  return createHmac('sha256', process.env.WHATSAPP_OTP_SECRET!).update(`${challengeId}:${code}`).digest('hex')
}

auth.post('/otp/request', rateLimit(20, 10 * 60_000), async (req, res) => {
  const input = requestSchema.parse(req.body)
  const table = input.qr ? await getQr(db,input.qr) : undefined
  const cafe = table ? await getCafe(db, table.cafe_id) : await getPublicCafe(input.cafe)
  if (!table && (!input.channel || !canUseChannel(cafe.settings,input.channel))) fail(409,'ORDER_CHANNEL_DISABLED','This ordering option is unavailable.')
  if (cafe.settings.emailRequired === true && !input.email) fail(400, 'EMAIL_REQUIRED', 'Enter your email to continue.')
  const result = await db.transaction(async (tx) => {
    await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`${cafe.id}:${input.phone}`])
    const limits = await one<{ last_request: Date | null; recent_attempts: number }>(tx,
      `select max(created_at) last_request,count(*)::int recent_attempts from otp_challenges
      where cafe_id=$1 and phone=$2 and created_at>now()-interval '1 hour'`, [cafe.id, input.phone])
    const retry = limits?.last_request && Math.ceil((new Date(limits.last_request).getTime() + otpOptions.resendIn * 1000 - Date.now()) / 1000)
    if ((limits?.recent_attempts || 0) >= 8) return { retry: 3600, id: '' }
    if (retry && retry > 0) return { retry, id: '' }
    const session = table ? await activeSession(tx,cafe.id,table.id,true)
      : await one<{ id: string }>(tx,'insert into table_sessions(cafe_id,channel) values($1,$2) returning id',[cafe.id,input.channel])
    if (!session) fail(409, 'TABLE_NOT_SEATED', 'Ask your server to open a dining session for this table.')
    await tx.query(`update otp_challenges set consumed_at=now()
      where cafe_id=$1 and phone=$2 and consumed_at is null`, [cafe.id, input.phone])
    const challenge = await one<{ id: string }>(tx, `insert into otp_challenges
      (cafe_id,table_session_id,name,phone,email,marketing_consent,expires_at)
      values ($1,$2,$3,$4,$5,$6,now()+interval '5 minutes') returning id`, [
      cafe.id, session.id, input.name, input.phone, input.email || null, input.marketingConsent,
    ])
    return { retry: 0, id: challenge!.id }
  })
  if (result.retry) {
    res.set('Retry-After', String(result.retry))
    fail(429, 'OTP_COOLDOWN', `Wait ${result.retry} seconds before requesting a new code.`)
  }
  if (whatsappOtp) {
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0')
    await db.query('update otp_challenges set code_hash=$2 where id=$1', [result.id, whatsappCodeHash(result.id, code)])
    try {
      const { sendWhatsapp } = await import('./whatsapp-link.js')
      await sendWhatsapp(cafe.id, input.phone, `Your ${cafe.name} verification code is ${code}. It expires in 5 minutes. Do not share this code.`)
    } catch {
      await db.query('update otp_challenges set consumed_at=now() where cafe_id=$1 and id=$2', [cafe.id, result.id])
      fail(503, 'OTP_UNAVAILABLE', 'We could not send a verification code. Please try again shortly.')
    }
  } else if (!mockOtp) {
    const client = authClient()
    if (!client) fail(503, 'OTP_UNAVAILABLE', 'Phone verification is temporarily unavailable.')
    const { error } = await client.auth.signInWithOtp({ phone: input.phone })
    if (error) {
      await db.query('update otp_challenges set consumed_at=now() where cafe_id=$1 and id=$2', [cafe.id, result.id])
      fail(503, 'OTP_UNAVAILABLE', 'We couldn’t send a verification code. Please try again shortly.')
    }
  }
  res.status(201).json({ challengeId: result.id, ...otpOptions })
})

interface Challenge {
  id: string
  cafe_id: string
  table_session_id: string
  name: string
  phone: string
  email: string | null
  marketing_consent: boolean
  attempts: number
  code_hash: string | null
}

export function safeCustomer(customer: Customer) {
  const { cafe_id, ...rest } = customer
  return rest
}

auth.post('/otp/verify', rateLimit(40, 10 * 60_000), async (req, res) => {
  const input = z.object({ challengeId: uuid, code: z.string().regex(/^\d{4,10}$/, 'Enter the verification code.') }).parse(req.body)
  const challenge = await one<Pick<Challenge, 'cafe_id' | 'phone'>>(db, 'select cafe_id,phone from otp_challenges where id=$1', [input.challengeId])
  if (!challenge) fail(410, 'OTP_EXPIRED', 'This verification code expired. Request a new code.')
  const result = await mutate(challenge.cafe_id, async (tx, emit) => {
    await tx.query('select pg_advisory_xact_lock(hashtext($1))', [`${challenge.cafe_id}:${challenge.phone}`])
    const current = await one<Challenge>(tx, `select * from otp_challenges
      where cafe_id=$1 and id=$2 and consumed_at is null and expires_at>now() for update`, [challenge.cafe_id, input.challengeId])
    if (!current) return { expired: true as const }
    if (current.attempts >= 5) return { limited: true as const }
    const session = await one<{ id: string }>(tx, `select id from table_sessions
      where cafe_id=$1 and id=$2 and status='active' for no key update`, [current.cafe_id, current.table_session_id])
    if (!session) return { expired: true as const }
    let valid: boolean
    if (mockOtp) {
      valid = timingSafeEqual(Buffer.from(hash(input.code)), Buffer.from(hash(otpCode)))
    } else if (whatsappOtp) {
      const expected = current.code_hash || ''
      const actual = whatsappCodeHash(current.id, input.code)
      valid = /^[a-f0-9]{64}$/.test(expected) && timingSafeEqual(Buffer.from(expected), Buffer.from(actual))
    } else {
      const client = authClient()
      if (!client) fail(503, 'OTP_UNAVAILABLE', 'Phone verification is temporarily unavailable.')
      const { data, error } = await client.auth.verifyOtp({ phone: current.phone, token: input.code, type: 'sms' })
      valid = !error && !!data.user
    }
    await tx.query('update otp_challenges set attempts=attempts+1 where cafe_id=$1 and id=$2', [current.cafe_id, current.id])
    if (!valid) return { incorrect: true as const }
    const customer = await one<Customer>(tx, `insert into customers (cafe_id,name,phone,email,marketing_consent)
      values($1,$2,$3,$4,$5) on conflict (cafe_id,phone) do update set name=excluded.name,
      email=coalesce(excluded.email,customers.email),marketing_consent=customers.marketing_consent or excluded.marketing_consent returning *`, [
      current.cafe_id, current.name, current.phone, current.email, current.marketing_consent,
    ])
    if (!customer) fail(500, 'IDENTIFICATION_FAILED', 'We couldn’t verify your details. Please try again.')
    await tx.query('update otp_challenges set consumed_at=now() where cafe_id=$1 and id=$2', [current.cafe_id, current.id])
    const credential = `guest.${token()}`
    await tx.query(`insert into customer_sessions (cafe_id,customer_id,table_session_id,token_hash,expires_at)
      values ($1,$2,$3,$4,now()+interval '24 hours')`, [current.cafe_id, customer.id, session.id, hash(credential)])
    await emit('customer.identified', customer.id, session.id)
    return { token: credential, customer: safeCustomer(customer), returning: customer.visits > 0 }
  })
  if ('expired' in result) fail(410, 'OTP_EXPIRED', 'This verification code expired. Request a new code.')
  if ('limited' in result) fail(429, 'OTP_ATTEMPTS', 'Too many attempts. Request a new verification code.')
  if ('incorrect' in result) fail(400, 'OTP_INCORRECT', 'Incorrect verification code. Please try again.')
  res.json(json(result))
})

export function privateResponse(res: Response) {
  res.set('Cache-Control', 'private, no-store')
}
