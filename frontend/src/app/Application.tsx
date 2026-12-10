import { lazy, useState, useEffect, Suspense } from 'react'
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import { WifiOff } from 'lucide-react'
import { Spinner } from '../shared/ui'

const Owner = lazy(() => import('../features/owner/OwnerPage'))
const Kitchen = lazy(() => import('../features/kitchen/KitchenPage'))
const Customer = lazy(() => import('../features/customer/CustomerPage'))
const Showcase = import.meta.env.DEV ? lazy(() => import('./Showcase')) : null

export function Application() {
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener('online', update)
    window.addEventListener('offline', update)
    return () => {
      window.removeEventListener('online', update)
      window.removeEventListener('offline', update)
    }
  }, [])
  return <BrowserRouter>
    {!online && <div className="offline-banner" role="status"><WifiOff size={16} /> You’re offline. Reconnect before submitting changes.</div>}
    <Suspense fallback={<div className="app-loading"><Spinner /></div>}>
      <Routes>
        <Route path="/" element={<Navigate to="/owner" replace />} />
        <Route path="/owner/*" element={<Owner />} />
        <Route path="/kitchen" element={<Kitchen />} />
        <Route path="/menu" element={<Customer />} />
        <Route path="/menu/:qr" element={<Customer />} />
        {Showcase && <Route path="/components" element={<Showcase />} />}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </Suspense>
  </BrowserRouter>
}
