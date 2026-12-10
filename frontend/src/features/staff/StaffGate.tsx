import { z } from 'zod'
import { type ReactNode, useState, useRef, useEffect } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { Link } from 'react-router-dom'
import { Coffee, ArrowUpRight } from 'lucide-react'
import type { StaffSession } from '../../shared/models'
import { useStaffToken, useSetStaffToken, useRead, useAction, apiBase } from '../../shared/api/client'
import { Button, Spinner, Field } from '../../shared/ui'

const loginSchema = z.object({ email: z.email('Enter a valid email address.'), password: z.string().min(1, 'Enter your password.') })
type LoginData = z.infer<typeof loginSchema>

export function StaffGate({ portal, children }: { portal: 'owner' | 'kitchen'; children: (session: StaffSession, logout: () => void) => ReactNode }) {
  const token = useStaffToken()
  const saveToken = useSetStaffToken()
  const session = useRead<StaffSession>(token ? '/auth/session' : null)
  const health = useRead<{ demo: boolean }>('/health', 'public')
  const [signIn, { isLoading }] = useAction()
  const [error, setError] = useState('')
  const didDemoLogin = useRef(false)
  const { register, handleSubmit, formState: { errors } } = useForm<LoginData>({ resolver: zodResolver(loginSchema) })
  const login = async (data: LoginData) => {
    setError('')
    try {
      const response = await signIn<{ token: string }>({ path: '/auth/login', body: data, audience: 'public' })
      saveToken(response.token)
    } catch (failure) {
      setError((failure as Error).message)
    }
  }
  const demoLogin = () => login({
    email: portal === 'owner' ? 'owner@emberoak.demo' : 'kitchen@emberoak.demo',
    password: 'EmberOakDemo!',
  })
  useEffect(() => {
    if (!import.meta.env.DEV || portal !== 'owner' || !health.data?.demo || token || didDemoLogin.current || sessionStorage.getItem('service-signed-out')) return
    didDemoLogin.current = true
    void demoLogin()
  }, [health.data?.demo, token, portal])

  const logout = () => {
    sessionStorage.setItem('service-signed-out', '1')
    void fetch(`${apiBase}/auth/logout`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, keepalive: true })
      .catch(() => undefined)
    saveToken('')
  }
  if (session.data) {
    if (portal === 'owner' && ['kitchen', 'chef'].includes(session.data.user.role)) return <div className="app-loading"><div className="login-card"><h1>Kitchen account</h1><Button asChild><Link to="/kitchen">Open kitchen display</Link></Button><Button variant="ghost" onClick={logout}>Sign out</Button></div></div>
    return children(session.data, logout)
  }
  if ((token && !session.isError) || health.isLoading || (isLoading && didDemoLogin.current)) return <div className="app-loading"><Spinner label="Opening your workspace" /></div>

  return <main className="login-layout">
    <div className="login-photograph" aria-hidden="true" />
    <section className="login-content">
      <div className="login-card">
        <div className="brand-mark"><Coffee size={23} /></div>
        <h1>{portal === 'owner' ? 'Café workspace' : 'Kitchen display'}</h1>
        <p>Sign in with your staff account.</p>
        <form className="form-stack" onSubmit={handleSubmit(login)}>
          <Field label="Email address"><input type="email" autoComplete="username" {...register('email')} /></Field>
          {errors.email && <span className="form-error">{errors.email.message}</span>}
          <Field label="Password"><input type="password" autoComplete="current-password" {...register('password')} /></Field>
          {errors.password && <span className="form-error">{errors.password.message}</span>}
          {(error || session.isError) && <p role="alert" className="form-error">{error || 'Your staff session has expired. Sign in again.'}</p>}
          <Button type="submit" disabled={isLoading}>{isLoading ? <Spinner /> : 'Sign in'}</Button>
        </form>
        {health.data?.demo && <Button variant="secondary" onClick={demoLogin} disabled={isLoading}>Use demo {portal === 'owner' ? 'owner' : 'kitchen'} account</Button>}
        <Link className="subtle-link" to="/menu">Open guest menu <ArrowUpRight size={15} /></Link>
      </div>
    </section>
  </main>
}
