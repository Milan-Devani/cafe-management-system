import { useEffect, useState } from 'react'

export function Elapsed({ since }: { since: string }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timeout = window.setInterval(() => setNow(Date.now()), 15_000)
    return () => window.clearInterval(timeout)
  }, [])
  const minutes = Math.max(0, Math.floor((now - new Date(since).getTime()) / 60000))
  return <span className="timer">{minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ''}{minutes % 60}m</span>
}
