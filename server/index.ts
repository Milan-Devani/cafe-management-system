import { randomUUID } from 'node:crypto'
import { createServer } from 'node:http'
import { pathToFileURL } from 'node:url'
import cors from 'cors'
import express from 'express'
import helmet from 'helmet'
import { admin } from './admin.js'
import { auth } from './auth.js'
import { demo, frontendUrl, mockOtp, port, production } from './config.js'
import { customerRoutes, publicRoutes } from './customer.js'
import { db } from './data.js'
import { attachEvents } from './events.js'
import { HttpError, rateLimit, sendError } from './http.js'
import { kitchen, owner } from './owner.js'

export const app = express()
app.disable('x-powered-by')
const proxyHops = Number(process.env.TRUST_PROXY_HOPS || 0)
if (Number.isInteger(proxyHops) && proxyHops > 0) app.set('trust proxy', proxyHops)
app.use(helmet({ strictTransportSecurity: production ? undefined : false }))
app.use(cors({ origin: frontendUrl.origin, methods: ['GET', 'POST', 'PATCH', 'DELETE'], allowedHeaders: ['Content-Type', 'Authorization'] }))
app.use(express.json({ limit: '128kb' }))

app.use('/api', (req, res, next) => {
  const id = randomUUID()
  const start = performance.now()
  res.locals.requestId = id
  res.set('X-Request-ID', id).set('Cache-Control', 'no-store')
  res.on('finish', () => {
    if (req.path === '/health' && res.statusCode < 400) return
    console.info(JSON.stringify({ level: 'info', requestId: id, method: req.method, route: req.route?.path,
      status: res.statusCode, ms: Math.round(performance.now() - start) }))
  })
  next()
}, rateLimit(400, 60_000))

app.get('/api/health', async (_req, res) => {
  await db.query('select 1')
  res.json({ status: 'ok', demo: demo && mockOtp })
})
app.use('/api/auth', auth)
app.use('/api/public', publicRoutes)
app.use('/api/customer', customerRoutes)
app.use('/api/owner', owner, admin)
app.use('/api/kitchen', kitchen)
app.use('/api', (_req, _res, next) => next(new HttpError(404, 'NOT_FOUND', 'This action could not be found.')))
app.use(sendError)

export function start() {
  const server = createServer(app)
  const closeEvents = attachEvents(server)
  server.listen(port, '0.0.0.0', () => console.info(JSON.stringify({ level: 'info', service: 'cafe-api', port, demo })))
  const cleanup = async () => {
    await closeEvents()
    await db.close()
    server.close()
  }
  process.once('SIGINT', () => void cleanup())
  process.once('SIGTERM', () => void cleanup())
  return server
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) start()
