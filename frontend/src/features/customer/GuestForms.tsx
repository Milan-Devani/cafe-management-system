import { z } from 'zod'
import { useForm, Controller } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { useState, useId, useEffect, type FormEvent } from 'react'
import { OTPInput, REGEXP_ONLY_DIGITS } from 'input-otp'
import { errorText, type useAction } from '../../shared/api/client'
import { Button, Select, Dialog } from '../../shared/ui'
import type { CheckoutContext, OtpVerification, CustomerProfile, Loyalty } from './types'

type Write = ReturnType<typeof useAction>[0]

type OtpChallenge = { challengeId: string; expiresIn: number; resendIn: number; demo: boolean; digits: number; channel?: 'sms' | 'whatsapp' }

type Identity = z.infer<typeof identitySchema>

const identitySchema = z.object({
  name: z.string().trim().min(2, 'Enter your full name.').max(100),
  country: z.string(),
  phone: z.string().trim().regex(/^[0-9\s()-]{7,18}$/, 'Enter a valid mobile number.'),
  email: z.union([z.literal(''), z.email('Enter a valid email address.')]),
  marketingConsent: z.boolean(),
})

const profileSchema = identitySchema.pick({ name: true, email: true, marketingConsent: true })
export type ProfileInput = z.infer<typeof profileSchema>

const countryOptions = [
  { value: '+91', label: 'India +91' },
  { value: '+44', label: 'UK +44' },
  { value: '+1', label: 'US & Canada +1' },
  { value: '+49', label: 'Germany +49' },
  { value: '+61', label: 'Australia +61' },
  { value: '+971', label: 'UAE +971' },
]

function normalizeNumber(country: string, rawPhone: string) {
  const digits = rawPhone.replace(/\D/g, '')
  return country + (country === '+91' ? digits : digits.replace(/^0+/, ''))
}

export function Identification({ context, requiredEmail, busy, write, onVerified, onBack }: {
  context: CheckoutContext
  requiredEmail: boolean
  busy: boolean
  write: Write
  onVerified: (verified: OtpVerification) => Promise<void>
  onBack: () => void
}) {
  const { register, control, handleSubmit, setError, clearErrors, formState: { errors } } = useForm<Identity>({
    resolver: zodResolver(identitySchema),
    defaultValues: { name: '', country: '+91', phone: '', email: '', marketingConsent: false },
  })
  const [sent, setSent] = useState<{ identity: Identity; challenge: OtpChallenge; canResendAt: number } | null>(null)
  const [code, setCode] = useState('')
  const [now, setNow] = useState(Date.now)
  const [otpError, setOtpError] = useState('')
  const nameId = useId()
  const phoneId = useId()
  const emailId = useId()
  const remaining = sent ? Math.max(0, Math.ceil((sent.canResendAt - now) / 1000)) : 0

  useEffect(() => {
    if (!remaining) return
    const timeout = window.setTimeout(() => setNow(Date.now()), 300)
    return () => clearTimeout(timeout)
  }, [now, remaining])

  async function sendOtp(identity: Identity) {
    const phone = normalizeNumber(identity.country, identity.phone)
    if ((!/^\+[1-9]\d{7,14}$/.test(phone)) || (identity.country === '+91' && phone.length !== 13)) {
      setError('phone', { message: 'Enter a valid mobile number for your country.' })
      return
    }
    if (requiredEmail && !identity.email) {
      setError('email', { message: 'Enter your email address.' })
      return
    }
    setOtpError('')
    clearErrors('root')
    try {
      const next = await write<OtpChallenge>({
        path: '/auth/otp/request',
        audience: 'public',
        body: { ...context, name: identity.name, phone, email: identity.email || undefined, marketingConsent: identity.marketingConsent },
      })
      const timestamp = Date.now()
      setCode('')
      setNow(timestamp)
      setSent({ identity, challenge: next, canResendAt: timestamp + next.resendIn * 1000 })
    } catch (error) {
      if (sent) setOtpError(errorText(error))
      else setError('root', { message: errorText(error) })
    }
  }

  async function verify(event: FormEvent) {
    event.preventDefault()
    if (!sent || code.length !== sent.challenge.digits || busy) return
    setOtpError('')
    try {
      const verified = await write<OtpVerification>({
        path: '/auth/otp/verify', audience: 'public', body: { challengeId: sent.challenge.challengeId, code },
      })
      await onVerified(verified)
    } catch (error) {
      setOtpError(errorText(error))
      setCode('')
    }
  }

  if (sent) {
    return (
      <form className="customer-form" onSubmit={verify}>
        <p>Enter the verification code for <strong>{normalizeNumber(sent.identity.country, sent.identity.phone)}</strong>.</p>
        {sent.challenge.channel === 'whatsapp' && <p>Check WhatsApp for your verification code.</p>}
        {sent.challenge.demo && <p className="customer-warning">Demo verification is active. Use code <strong>0000</strong>.</p>}
        <OTPInput
          aria-label={`${sent.challenge.digits}-digit verification code`}
          autoFocus
          autoComplete="one-time-code"
          maxLength={sent.challenge.digits}
          inputMode="numeric"
          pattern={REGEXP_ONLY_DIGITS}
          value={code}
          aria-invalid={Boolean(otpError)}
          onChange={setCode}
          containerClassName="customer-otp"
          render={({ slots }) => slots.map((slot, index) => <span key={index} className="customer-otp-slot" data-active={slot.isActive}>{slot.char || (slot.hasFakeCaret ? '|' : '')}</span>)}
        />
        {otpError && <p className="customer-warning" role="alert">{otpError}</p>}
        <Button type="submit" disabled={busy || code.length !== sent.challenge.digits}>
          {busy ? 'Verifying…' : 'Verify & continue'}
        </Button>
        <div className="customer-customer-actions">
          <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => { setSent(null); setOtpError('') }}>Change mobile number</Button>
          <Button type="button" variant="ghost" size="sm" disabled={busy || remaining > 0} onClick={() => { void sendOtp(sent.identity) }}>
            {remaining ? `Resend in ${remaining}s` : 'Resend code'}
          </Button>
        </div>
      </form>
    )
  }

  return (
    <form className="customer-form" onSubmit={handleSubmit(sendOtp)} noValidate>
      <div className="customer-field">
        <label htmlFor={nameId}>Full name</label>
        <input id={nameId} className="customer-input" autoComplete="name" maxLength={100} aria-invalid={!!errors.name} aria-describedby={errors.name ? nameId + '-error' : undefined} {...register('name')} />
        {errors.name && <small id={nameId + '-error'} role="alert">{errors.name.message}</small>}
      </div>
      <div className="customer-field">
        <label htmlFor={phoneId}>Mobile number</label>
        <div className="customer-phone">
          <Controller name="country" control={control} render={({ field }) => (
            <Select value={field.value} onValueChange={field.onChange} options={countryOptions} ariaLabel="Mobile country code" />
          )} />
          <input id={phoneId} className="customer-input" type="tel" autoComplete="tel-national" maxLength={18} aria-invalid={!!errors.phone} aria-describedby={errors.phone ? phoneId + '-error' : undefined} {...register('phone')} />
        </div>
        {errors.phone && <small id={phoneId + '-error'} role="alert">{errors.phone.message}</small>}
      </div>
      <div className="customer-field">
        <label htmlFor={emailId}>{requiredEmail ? 'Email address' : 'Email address (optional)'}</label>
        <input id={emailId} className="customer-input" type="email" autoComplete="email" maxLength={254} aria-invalid={!!errors.email} aria-describedby={errors.email ? emailId + '-error' : undefined} {...register('email')} />
        {errors.email && <small id={emailId + '-error'} role="alert">{errors.email.message}</small>}
      </div>
      <label className="customer-choice">
        <input type="checkbox" {...register('marketingConsent')} />
        <span>Send me offers and rewards on WhatsApp.</span>
      </label>
      <p className="customer-micro">We use your number to verify your order and keep your visit history.</p>
      {errors.root && <p className="customer-warning" role="alert">{errors.root.message}</p>}
      <Button type="submit" disabled={busy}>{busy ? 'Sending…' : 'Send verification code'}</Button>
      <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={onBack}>Back to order</Button>
    </form>
  )
}

export function Feedback({ busy, note, onClose, onSubmit }: {
  busy: boolean
  note: string
  onClose: () => void
  onSubmit: (rating: number, comment: string) => Promise<void>
}) {
  const [rating, setRating] = useState(0)
  const [comment, setComment] = useState('')
  const ratingId = useId()
  function send(event: FormEvent) {
    event.preventDefault()
    if (rating && !busy) void onSubmit(rating, comment.trim())
  }
  return (
    <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }} title="How was your visit?" className="customer-overlay">
      <form className="customer-form" onSubmit={send}>
        <fieldset className="customer-field">
          <legend>Rating</legend>
          <div className="customer-ratings">
            {[1, 2, 3, 4, 5].map(value => <label key={value} className="customer-rating">
              <input type="radio" name={ratingId} checked={value === rating} value={value} onChange={() => setRating(value)} aria-label={`${value} of 5`} />
              <span>{value}</span>
            </label>)}
          </div>
        </fieldset>
        <label className="customer-field">
          Comments (optional)
          <textarea className="customer-input" rows={4} maxLength={1000} value={comment} onChange={event => setComment(event.target.value)} />
        </label>
        {note && <p className="customer-warning" role="alert">{note}</p>}
        <Button type="submit" disabled={busy || !rating}>{busy ? 'Sending…' : 'Send feedback'}</Button>
      </form>
    </Dialog>
  )
}

export function Profile({ customer, loyalty, busy, error, onClose, onSave }: {
  customer: CustomerProfile
  loyalty?: Loyalty
  busy: boolean
  error: string
  onClose: () => void
  onSave: (data: ProfileInput) => Promise<void>
}) {
  const { register, handleSubmit, formState: { errors } } = useForm<ProfileInput>({
    resolver: zodResolver(profileSchema),
    defaultValues: { name: customer.name || '', email: customer.email || '', marketingConsent: Boolean(customer.marketingConsent) },
  })
  return <Dialog open onOpenChange={open => { if (!open && !busy) onClose() }} title="Your profile" className="customer-overlay">
    <form className="customer-form" noValidate onSubmit={handleSubmit(onSave)}>
      <label className="customer-field">Full name <input className="customer-input" autoComplete="name" aria-invalid={!!errors.name} {...register('name')} />
        {errors.name && <small role="alert">{errors.name.message}</small>}
      </label>
      <label className="customer-field">Email address <input className="customer-input" type="email" autoComplete="email" aria-invalid={!!errors.email} {...register('email')} />
        {errors.email && <small role="alert">{errors.email.message}</small>}
      </label>
      <label className="customer-choice"><input type="checkbox" {...register('marketingConsent')} /><span>Send me offers and rewards on WhatsApp.</span></label>
      {loyalty && <div>
        <p><strong>{loyalty.points} loyalty points</strong> across {loyalty.visits} {loyalty.visits === 1 ? 'visit' : 'visits'}</p>
        {loyalty.ledger.length > 0 && <ul className="customer-items">{loyalty.ledger.slice(0, 8).map(entry => <li key={entry.id} className="customer-track-row">
          <span>{({ purchase: 'Earned on a visit', redemption: 'Redeemed', reversal: 'Restored' } as Record<string, string>)[entry.reason] || entry.reason}</span>
          <strong>{entry.points > 0 ? '+' : ''}{entry.points}</strong>
        </li>)}</ul>}
      </div>}
      {error && <p className="customer-warning" role="alert">{error}</p>}
      <Button type="submit" disabled={busy}>Save profile</Button>
    </form>
  </Dialog>
}
