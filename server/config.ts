import 'dotenv/config'
import { createClient } from '@supabase/supabase-js'

export const production = process.env.NODE_ENV === 'production'
export const demo = !production && !process.env.DATABASE_URL && process.env.ENABLE_DEMO !== 'false'
export const frontendUrl = new URL(process.env.FRONTEND_URL || 'http://localhost:5173')
export const allowedFrontendOrigins = production
  ? [frontendUrl.origin]
  : [...new Set([frontendUrl.origin, 'http://localhost:5173', 'http://127.0.0.1:5173'])]
export const port = Number(process.env.PORT) || 5000

const otpProvider = process.env.OTP_PROVIDER || (demo ? 'mock' : 'supabase')
export const whatsappOtp = otpProvider === 'baileys'
export const mockOtp = otpProvider === 'mock'
export const otpCode = process.env.MOCK_OTP_CODE || '0000'

if (!['mock', 'supabase', 'baileys'].includes(otpProvider)) throw new Error('OTP_PROVIDER must be mock, supabase, or baileys.')
if (whatsappOtp && (!process.env.WHATSAPP_OTP_SECRET || process.env.WHATSAPP_OTP_SECRET.length < 32 || !process.env.WHATSAPP_SESSION_DIR)) {
  throw new Error('WhatsApp OTP requires WHATSAPP_SESSION_DIR and a WHATSAPP_OTP_SECRET of at least 32 characters.')
}
if (mockOtp && (!demo || process.env.ENABLE_MOCK_OTP === 'false')) throw new Error('Mock OTP is restricted to embedded development mode.')
if (mockOtp && !/^\d{4}$/.test(otpCode)) throw new Error('Mock OTP must be four digits.')
if (production) {
  if (!process.env.DATABASE_URL || !process.env.SUPABASE_URL || !process.env.SUPABASE_ANON_KEY) {
    throw new Error('Production requires DATABASE_URL, SUPABASE_URL, and SUPABASE_ANON_KEY.')
  }
  if (process.env.ENABLE_MOCK_OTP === 'true' || frontendUrl.protocol !== 'https:') {
    throw new Error('Production requires live OTP and an HTTPS frontend.')
  }
}

export const supabaseOptions = {
  auth: { autoRefreshToken: false, persistSession: false, detectSessionInUrl: false },
}

export function authClient() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_ANON_KEY
  return url && key ? createClient(url, key, supabaseOptions) : undefined
}

export function serviceClient() {
  const url = process.env.SUPABASE_URL
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  return url && key ? createClient(url, key, supabaseOptions) : undefined
}
