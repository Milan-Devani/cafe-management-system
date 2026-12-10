import type { Server as HttpServer } from 'node:http'
import { Server } from 'socket.io'
import { authenticateToken, type Principal } from './auth.js'
import { frontendUrl, serviceClient } from './config.js'
import { db, type QueryRunner } from './data.js'
import { one } from './http.js'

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
    cors: { origin: frontendUrl.origin },
    allowRequest: (req, done) => done(null, !req.headers.origin || req.headers.origin === frontendUrl.origin),
  })
  io.use(async (socket, next) => {
    try {
      const credential: unknown = socket.handshake.auth.token
      const principal = typeof credential === 'string' ? await authenticateToken(credential) : undefined
      if (!principal) return next(new Error('Sign in to receive live updates.'))
      socket.data.principal = principal
      next()
    } catch {
      next(new Error('Unable to authorize live updates.'))
    }
  })
  io.on('connection', (socket) => {
    const principal = socket.data.principal as Principal
    void socket.join(`credential:${principal.tokenHash}`)
    void socket.join(principal.kind === 'staff'
      ? `staff:${principal.cafeId}` : `dining:${principal.cafeId}:${principal.sessionId}`)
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
