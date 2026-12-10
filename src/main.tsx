import { StrictMode, Suspense, lazy, useEffect, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { Provider } from 'react-redux'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import { WifiOff } from 'lucide-react'
import '@fontsource-variable/dm-sans'
import '@fontsource-variable/fraunces'
import { store } from './client'
import { Spinner } from './ui'
import './styles.css'

const Owner = lazy(() => import('./Owner'))
const Kitchen = lazy(() => import('./Kitchen'))
const Customer = lazy(() => import('./Customer'))
const Showcase = import.meta.env.DEV ? lazy(() => import('./Showcase')) : null

function Application() {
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

document.documentElement.classList.add('js')
createRoot(document.getElementById('root')!).render(<StrictMode><Provider store={store}><Application /></Provider></StrictMode>)
