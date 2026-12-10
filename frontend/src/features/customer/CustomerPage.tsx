import { useParams, useSearchParams } from 'react-router-dom'
import { useRef, useEffect } from 'react'
import { ChefHat } from 'lucide-react'
import { useLive, useRead, errorText } from '../../shared/api/client'
import type { Menu } from './types'
import { cartKey } from './cart'
import { CustomerMenu } from './CustomerMenu'
import { Spinner, Empty, Button } from '../../shared/ui'
import './customer.css'

export default function Customer() {
  const { qr } = useParams<{ qr: string }>()
  const [params] = useSearchParams()
  const cafe = params.get('cafe')?.slice(0, 100)
  const requestedChannel = params.get('channel')
  const channel = !qr && (requestedChannel === 'takeaway' || requestedChannel === 'delivery') ? requestedChannel : undefined
  useLive('customer', qr, cafe)
  const path = qr ? `/public/menu?qr=${encodeURIComponent(qr)}` : cafe ? `/public/menu?cafe=${encodeURIComponent(cafe)}` : '/public/menu'
  const menu = useRead<Menu>(path, 'public')
  const lastMenu = useRef<{ path: string; menu: Menu }>(null)
  const displayed = menu.data || (!menu.isError && lastMenu.current?.path === path ? lastMenu.current.menu : undefined)
  useEffect(() => {
    if (menu.data) lastMenu.current = { path, menu: menu.data }
  }, [path, menu.data])
  if (displayed) {
    const key = cartKey(qr || channel, displayed)
    return <CustomerMenu key={key} storageKey={key} menu={displayed} qr={qr} channel={channel} />
  }
  return <main className="customer customer-width customer-standalone">
    {menu.isLoading || menu.isFetching ? <Spinner label="Loading the menu" /> : (
      <Empty title={qr ? 'The table menu is unavailable' : 'The menu is unavailable'} icon={<ChefHat size={24} />}>
        <p>{menu.error ? errorText(menu.error) : 'Check the table QR code and try again.'}</p>
        <Button variant="secondary" onClick={() => { void menu.refetch() }}>Try again</Button>
      </Empty>
    )}
  </main>
}
