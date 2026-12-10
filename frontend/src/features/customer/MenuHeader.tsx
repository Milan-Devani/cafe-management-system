import { Coffee, Utensils } from 'lucide-react'
import type { Menu } from './types'

export function MenuHeader({ cafe, displayTable }: { cafe: Menu['cafe']; displayTable: string }) {
  return (
    <>
      <header className="customer-top">
        <div className="customer-width customer-top-inner">
          <div className="customer-brand">
            {cafe.logoUrl ? <img src={cafe.logoUrl} alt="" /> : <div className="customer-brand-icon"><Coffee size={22} aria-hidden="true" /></div>}
            <span className="customer-brand-name">{cafe.name}</span>
          </div>
          {displayTable && <span className="customer-table"><Utensils size={15} aria-hidden="true" /> {displayTable}</span>}
        </div>
      </header>
      <div className="customer-width">
        <section className="customer-hero">
          <div className="customer-hero-copy">
            <h1>{cafe.name}</h1>
            <p>{cafe.settings?.welcomeMessage || cafe.welcomeMessage || cafe.description || 'Take a look at what’s on the menu today.'}</p>
          </div>
          <img src={cafe.heroUrl || '/menu/cafe.webp'} alt="" fetchPriority="high" />
        </section>
      </div>
    </>
  )
}
