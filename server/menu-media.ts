import { randomUUID } from 'node:crypto'
import { Router, raw } from 'express'
import { getStaff, type Staff } from './auth.js'
import { serviceClient } from './config.js'
import { db } from './data.js'
import { fail, one, rateLimit, uuid } from './http.js'

export const media = Router()
const bucket = 'menu-images'
const fileTypes = ['image/jpeg', 'image/png', 'image/webp'] as const
type Mime = typeof fileTypes[number]

function supported(body: Buffer, mime: Mime) {
  if (body.length < 16) return false
  if (mime === 'image/jpeg') return body.subarray(0, 3).equals(Buffer.from([255, 216, 255]))
  if (mime === 'image/png') return body.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
  return body.toString('ascii', 0, 4) === 'RIFF' && body.toString('ascii', 8, 12) === 'WEBP'
}

function origin() {
  const configured = process.env.PUBLIC_API_ORIGIN
  if (!configured) fail(503, 'UPLOAD_UNAVAILABLE', 'Configure hosted photo storage to upload a file.')
  const url = new URL(configured)
  if (url.protocol !== 'https:') fail(503, 'UPLOAD_UNAVAILABLE', 'Photo storage requires an HTTPS API address.')
  return url.origin
}

media.post('/owner/menu-image', rateLimit(24, 60_000), async (req, res, next) => {
  res.locals.staff = await getStaff(req, 'menuWrite')
  next()
}, raw({ type: [...fileTypes], limit: '5mb' }), async (req, res) => {
  const staff = res.locals.staff as Staff
  const mime = req.get('Content-Type')?.split(';')[0] as Mime
  if (!fileTypes.includes(mime) || !Buffer.isBuffer(req.body) || !supported(req.body, mime)) {
    fail(400, 'INVALID_IMAGE', 'Choose a valid JPG, PNG or WebP photo.')
  }
  const client = serviceClient()
  if (!client) fail(503, 'UPLOAD_UNAVAILABLE', 'Configure hosted photo storage to upload a file.')
  const base = origin()
  const photo = randomUUID()
  const { error } = await client.storage.from(bucket).upload(`${staff.cafeId}/${photo}`, req.body, { contentType: mime, upsert: false })
  if (error) fail(502, 'UPLOAD_FAILED', 'The photo could not be saved.')
  res.status(201).json({ imageUrl: `${base}/api/public/menu-photo/${staff.cafeId}/${photo}` })
})

media.get('/public/menu-photo/:cafe/:photo', async (req, res) => {
  const cafe = uuid.parse(req.params.cafe)
  const photo = uuid.parse(req.params.photo)
  const path = `/api/public/menu-photo/${cafe}/${photo}`
  const linked = await one(db, `select m.id from menu_items m join menu_categories c on (m.cafe_id,m.category_id)=(c.cafe_id,c.id)
    where m.cafe_id=$1 and m.image_url=$2 and c.active limit 1`, [cafe, origin() + path])
  if (!linked) fail(404, 'IMAGE_NOT_FOUND', 'This photo is unavailable.')
  const client = serviceClient()
  const result = await client?.storage.from(bucket).download(`${cafe}/${photo}`)
  if (!result?.data || !fileTypes.includes(result.data.type as Mime)) fail(404, 'IMAGE_NOT_FOUND', 'This photo is unavailable.')
  res.set('Cross-Origin-Resource-Policy', 'cross-origin').set('Cache-Control', 'public, max-age=60')
    .type(result.data.type).send(Buffer.from(await result.data.arrayBuffer()))
})
