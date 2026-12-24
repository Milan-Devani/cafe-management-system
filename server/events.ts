import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { authenticateToken, type Principal } from './auth.js'
import { allowedFrontendOrigins, serviceClient } from './config.js'
import { db, type QueryRunner } from './data.js'
import { one } from './http.js'
import { getPublicCafe, getQr } from './queries.js'

interface Change {
  id: string
  cafe_id: string
  topic: string
  entity_id: string | null
  table_session_id: string | null
}

type Signal = (topic: string, entityId?: string | null, sessionId?: string | null) => Promise<void>
let io: Server | undefined
const published = new Set<string>()

export function revokeSockets(token: string) {
  io?.in(`credential:${token}`).disconnectSockets(true)
}

function publish(change: Change) {
  if (published.has(change.id)) return
  published.add(change.id)
  if (published.size >= 2_000) {
    const first = published.values().next().value
    if (first) published.delete(first)
  }
  const payload = { topic: change.topic }
  io?.to(`staff:${change.cafe_id}`).emit('change', payload)
  if (change.table_session_id) io?.to(`dining:${change.cafe_id}:${change.table_session_id}`).emit('change', payload)
  if (/^(menu|categories|tables|table|request-types)\.|^cafe\.settings\./.test(change.topic)) {
    io?.to(`menu:${change.cafe_id}`).emit('change', { topic: 'menu.refresh' })
  }
}

export async function mutate<Result>(cafeId: string, work: (runner: QueryRunner, signal: Signal) => Promise<Result>) {
  const changes: Change[] = []
  const result = await db.transaction((tx) => work(tx, async (topic, entityId = null, sessionId = null) => {
    const event = await one<Change>(tx, `insert into outbox_events (cafe_id,topic,entity_id,table_session_id)
      values ($1,$2,$3,$4) returning id,cafe_id,topic,entity_id,table_session_id`, [cafeId, topic, entityId, sessionId])
    if (event) changes.push(event)
  }))
  for (const event of changes) publish(event)
  return result
}

export async function audit(tx: QueryRunner, staff: { cafeId: string; id: string }, action: string, entityId: string | null, details: object = {}) {
  await tx.query('insert into audit_logs (cafe_id,staff_id,action,entity_id,details) values ($1,$2,$3,$4,$5)', [
    staff.cafeId, staff.id, action, entityId, JSON.stringify(details),
  ])
}

export function attachEvents(server: HttpServer) {
  io = new Server(server, {
    cors: { origin: allowedFrontendOrigins },
    allowRequest: (req, done) => done(null, !req.headers.origin || allowedFrontendOrigins.includes(req.headers.origin)),
  })
  io.use(async (socket, next) => {
    try {
      const credential: unknown = socket.handshake.auth.token
      const principal = typeof credential === 'string' ? await authenticateToken(credential) : undefined
      if (principal) socket.data.principal = principal
      else if (socket.handshake.auth.audience === 'customer') {
        const { qr, cafe } = socket.handshake.auth
        socket.data.cafe = typeof qr === 'string' && qr.length <= 128
          ? (await getQr(db, qr)).cafe_id
          : (await getPublicCafe(typeof cafe === 'string' ? cafe.slice(0,100) : undefined)).id
      } else return next(new Error('Sign in to receive live updates.'))
      next()
    } catch {
      next(new Error('Unable to authorize live updates.'))
    }
  })
  io.on('connection', (socket) => {
    const principal = socket.data.principal as Principal | undefined
    if (!principal) {
      void socket.join(`menu:${socket.data.cafe}`)
      return
    }
    void socket.join(`credential:${principal.tokenHash}`)
    void socket.join(principal.kind === 'staff'
      ? `staff:${principal.cafeId}` : `dining:${principal.cafeId}:${principal.sessionId}`)
    if (principal.kind === 'guest') void socket.join(`menu:${principal.cafeId}`)
    const check = setInterval(async () => {
      try {
        const current = await authenticateToken(socket.handshake.auth.token)
        if (!current) socket.disconnect(true)
      } catch {
        socket.disconnect(true)
      }
    }, 60_000).unref()
    socket.on('disconnect', () => clearInterval(check))
  })
  const supabase = serviceClient()
  const channel = supabase?.channel('server-order-outbox').on('postgres_changes', {
    event: 'INSERT', schema: 'public', table: 'outbox_events',
  }, (payload) => publish(payload.new as Change)).subscribe((status) => {
    if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') console.warn(JSON.stringify({ level: 'warn', service: 'supabase-realtime', status }))
  })
  return async () => {
    if (channel) await supabase?.removeChannel(channel)
    await io?.close()
  }
}
