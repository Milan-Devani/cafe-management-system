import { mkdir, readdir } from 'node:fs/promises'
import { isAbsolute, join } from 'node:path'
import { Router } from 'express'
import QRCode from 'qrcode'
import pino from 'pino'
import { getStaff } from './auth.js'
import { fail } from './http.js'

type Link = {
  status: 'connecting' | 'qr' | 'connected' | 'disconnected'
  qr?: string
  socket?: Awaited<ReturnType<typeof import('baileys')['default']>>
  closeStore?: () => void
  pending?: Promise<void>
}

const links = new Map<string, Link>()
const cafeIdPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const logger = pino({ level: 'silent' })
export const whatsappLink = Router()

function sessionDirectory() {
  const path = process.env.WHATSAPP_SESSION_DIR
  if (!path || !isAbsolute(path)) fail(503, 'WHATSAPP_NOT_CONFIGURED', 'WhatsApp connection is not configured on this server.')
  return path
}

async function connect(cafeId: string) {
  if (!cafeIdPattern.test(cafeId)) throw new Error('Invalid cafe identifier.')
  const directory = sessionDirectory()
  let link = links.get(cafeId)
  if (link?.pending) return link.pending
  if (link?.socket) {
    if (link.status === 'disconnected') {
      link.status = 'connecting'
      void link.socket.connect().catch(() => { link!.status = 'disconnected' })
    }
    return
  }
  link ??= { status: 'connecting' }
  links.set(cafeId, link)
  const current = link
  current.status = 'connecting'
  current.pending = (async () => {
    await mkdir(directory, { recursive: true, mode: 0o700 })
    const { default: makeWASocket, useSqliteAuthState } = await import('baileys')
    const store = await useSqliteAuthState({ dbPath: join(directory, `${cafeId}.sqlite`) })
    current.closeStore = store.close
    const socket = makeWASocket({ auth: store.state, logger, autoConnect: false, syncFullHistory: false })
    current.socket = socket
    socket.ev.on('creds.update', () => { void store.saveCreds().catch(() => { current.status = 'disconnected' }) })
    socket.ev.on('connection.update', ({ connection, qr }) => {
      if (qr) { current.qr = qr; current.status = 'qr' }
      if (connection === 'open') { current.qr = undefined; current.status = 'connected' }
      if (connection === 'close') { current.qr = undefined; current.status = 'disconnected' }
    })
    void socket.connect().catch(() => { current.status = 'disconnected' })
  })().catch((error) => {
    current.status = 'disconnected'
    current.socket = undefined
    current.closeStore?.()
    current.closeStore = undefined
    throw error
  }).finally(() => { current.pending = undefined })
  return current.pending
}

export async function sendWhatsapp(cafeId: string, phone: string, text: string) {
  const link = links.get(cafeId)
  if (!link?.socket || link.status !== 'connected') fail(503, 'WHATSAPP_DISCONNECTED', 'WhatsApp is not connected.')
  if (!/^\+[1-9]\d{7,14}$/.test(phone)) throw new Error('Invalid WhatsApp phone number.')
  const result = await link.socket.sendMessage(`${phone.slice(1)}@s.whatsapp.net`, { text })
  if (!result?.key?.id) throw new Error('WhatsApp did not acknowledge the message.')
  return result.key.id
}

export function whatsappConnected(cafeId: string) {
  return links.get(cafeId)?.status === 'connected'
}

export function connectedWhatsappCafes() {
  return [...links].filter(([, link]) => link.status === 'connected').map(([cafeId]) => cafeId)
}

whatsappLink.get('/whatsapp', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  sessionDirectory()
  const link = links.get(staff.cafeId)
  res.set('Cache-Control', 'private, no-store')
  res.json({ status: link?.status ?? 'disconnected', qr: link?.qr ? await QRCode.toDataURL(link.qr) : null })
})

whatsappLink.post('/whatsapp/connect', async (req, res) => {
  const staff = await getStaff(req, 'admin')
  await connect(staff.cafeId)
  res.status(202).json({ status: links.get(staff.cafeId)?.status })
})

export async function restoreWhatsappLinks() {
  if (!process.env.WHATSAPP_SESSION_DIR) return
  const directory = sessionDirectory()
  await mkdir(directory, { recursive: true, mode: 0o700 })
  for (const file of await readdir(directory)) {
    const match = /^([0-9a-f-]{36})\.sqlite$/i.exec(file)
    if (match && cafeIdPattern.test(match[1])) void connect(match[1]).catch(() => {})
  }
}

export async function closeWhatsappLinks() {
  for (const link of links.values()) {
    try { await link.socket?.end(undefined) } catch { /* Already closed. */ }
    link.closeStore?.()
  }
  links.clear()
}
