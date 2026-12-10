import { createHash, randomBytes } from 'node:crypto'
import type { ErrorRequestHandler, RequestHandler } from 'express'
import { z, ZodError } from 'zod'
import type { QueryRunner } from './data.js'

export class HttpError extends Error {
  constructor(public readonly status: number, public readonly code: string, message: string) {
    super(message)
  }
}

export function fail(status: number, code: string, message: string): never {
  throw new HttpError(status, code, message)
}

export const uuid = z.string().uuid()
export const qrText = z.string().trim().min(16).max(128)
export const idempotencyKey = z.string().min(8).max(128).regex(/^[\w-]+$/)
export const phone = z.string().trim().max(30).transform((value) => value.replace(/[\s().-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{7,14}$/, 'Enter a valid phone number with the country code.'))
export const money = z.number().int().min(0).max(100_000_000)
export const limit = z.coerce.number().int().min(1).max(250).default(100)
export const offset = z.coerce.number().int().min(0).max(100_000).default(0)

export function hash(text: string) {
  return createHash('sha256').update(text, 'utf8').digest('hex')
}

export function token() {
  return randomBytes(32).toString('base64url')
}

export function reference(prefix: string) {
  return `${prefix}-${randomBytes(5).toString('hex').toUpperCase()}`
}

export async function one<Row extends object = Record<string, unknown>>(runner: QueryRunner, sql: string, params: readonly unknown[] = []) {
  return (await runner.query<Row>(sql, params)).rows[0]
}

export function json(value: unknown): unknown {
  if (value instanceof Date) return value.toISOString()
  if (Array.isArray(value)) return value.map(json)
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, entry]) => [
      key.replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase()), json(entry),
    ]))
  }
  return value
}

export function rateLimit(max: number, windowMs: number): RequestHandler {
  const buckets = new Map<string, { reset: number; count: number }>()
  let lastSweep = 0
  return (req, res, next) => {
    const now = Date.now()
    if (now - lastSweep >= windowMs) {
      lastSweep = now
      for (const [key, value] of buckets) if (value.reset <= now) buckets.delete(key)
    }
    const key = req.ip || req.socket.remoteAddress || 'unknown'
    let bucket = buckets.get(key)
    if (!bucket || bucket.reset <= now) {
      bucket = { reset: now + windowMs, count: 0 }
      buckets.set(key, bucket)
    }
    if (++bucket.count > max) {
      res.set('Retry-After', String(Math.ceil((bucket.reset - now) / 1000)))
      next(new HttpError(429, 'RATE_LIMIT', 'Too many requests. Please wait a moment and try again.'))
      return
    }
    next()
  }
}

export const sendError: ErrorRequestHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error)
  if (error instanceof HttpError) {
    res.status(error.status).json({ error: { code: error.code, message: error.message }, requestId: res.locals.requestId })
    return
  }
  if (error instanceof ZodError) {
    const issue = error.issues[0]
    const field = issue?.path.map(String).join('.')
    res.status(400).json({ error: { code: 'INVALID_INPUT', message: issue?.message || 'Check the fields and try again.', field }, requestId: res.locals.requestId })
    return
  }
  const dbErrors: Record<string, [number, string, string]> = {
    '23505': [409, 'ALREADY_EXISTS', 'An entry with these details already exists.'],
    '23503': [409, 'ENTRY_IN_USE', 'This entry is missing or is still in use.'],
    '23514': [400, 'INVALID_INPUT', 'These details are outside allowed limits.'],
  }
  if (error?.code === 'P0001' && error.message === 'INSUFFICIENT_STOCK') {
    res.status(409).json({ error: { code: 'INSUFFICIENT_STOCK', message: 'Update the required ingredient stock before preparing this order.' } })
    return
  }
  if (dbErrors[error?.code]) {
    const [status, code, message] = dbErrors[error.code]
    res.status(status).json({ error: { code, message }, requestId: res.locals.requestId })
    return
  }
  if (error instanceof SyntaxError && 'body' in error) {
    res.status(400).json({ error: { code: 'INVALID_JSON', message: 'The request data could not be read.' }, requestId: res.locals.requestId })
    return
  }
  if (error?.status === 413) {
    res.status(413).json({ error: { code: 'UPLOAD_TOO_LARGE', message: 'This file is too large.' }, requestId: res.locals.requestId })
    return
  }
  console.error(JSON.stringify({ level: 'error', requestId: res.locals.requestId, method: req.method,
    route: req.route?.path, code: error?.code, name: error?.name, stack: error?.stack?.split('\n').slice(1, 5) }))
  res.status(500).json({ error: { code: 'SERVER_ERROR', message: 'Something went wrong. Please try again.' }, requestId: res.locals.requestId })
}
