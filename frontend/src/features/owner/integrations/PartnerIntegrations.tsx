import { useState, type FormEvent } from 'react'
import { useAction, useRead, errorText } from '../../../shared/api/client'
import { type MenuItem, orderNumber } from '../../../shared/models'
import { Empty, Button, statusText, Status, Dialog, Field, Select } from '../../../shared/ui'

type Integration = { provider:string;mode:string;orders:number }

export function PartnerIntegrations({ canManage }: {canManage:boolean}) {
  const [provider,setProvider] = useState('')
  const [item,setItem] = useState('')
  const [error,setError] = useState('')
  const [notice,setNotice] = useState('')
  const [send,{isLoading}] = useAction()
  const query=useRead<Integration[]>('/owner/integrations')
  const menu=useRead<MenuItem[]>(provider ? '/owner/menu?limit=250' : null)
  async function simulate(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form=new FormData(event.currentTarget)
    const reference=String(form.get('reference'))
    const entries=[{itemId:item,quantity:Number(form.get('quantity'))}]
    setError('')
    try {
      const body=provider==='zomato' ? {restaurantOrder:reference,products:entries} : {ticket:reference,entries}
      const result=await send<{number:string}>({path:`/owner/integrations/${provider}/sandbox-orders`,body})
      setNotice(`Sandbox ticket ${orderNumber(result.number)} is available in the kitchen.`)
      setProvider('')
    } catch (failure) { setError(errorText(failure)) }
  }
  return <>
    {query.isError && <Empty title="Integration status is unavailable"><Button onClick={() => void query.refetch()}>Try again</Button></Empty>}
    {notice && <p className="muted" role="status">{notice}</p>}
    <div className="tables-grid">{query.data?.map((entry) => <section key={entry.provider} className="panel table-tile">
      <h2>{statusText(entry.provider)}</h2><Status value={entry.mode}/>
      {entry.mode==='local_sandbox' ? <><p>{entry.orders} sandbox orders</p>
        {canManage && <Button size="sm" onClick={() => { setError('');setItem('');setProvider(entry.provider) }}>Send a sandbox order</Button>}</>
        : <p className="muted">Enable an authorized partner connection before importing live orders.</p>}
    </section>)}</div>
    <Dialog open={Boolean(provider)} onOpenChange={(active) => { if (!active) setProvider('') }} title={`${statusText(provider)} sandbox order`}
      description="Creates a local kitchen ticket using the sandbox payload.">
      <form className="form-stack" onSubmit={simulate}>
        <Field label="Sandbox order reference"><input name="reference" defaultValue={`demo-${Date.now()}`} required pattern="[a-zA-Z0-9_-]+" maxLength={100}/></Field>
        <Field label="Menu item"><Select value={item} onValueChange={setItem} ariaLabel="Sandbox menu item"
          options={(menu.data ?? []).filter((row) => row.available).map((row) => ({value:row.id,label:row.name}))}/></Field>
        <Field label="Quantity"><input type="number" name="quantity" min="1" max="30" defaultValue="1" required/></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button type="submit" disabled={!item || isLoading}>Create sandbox ticket</Button>
      </form>
    </Dialog>
  </>
}
