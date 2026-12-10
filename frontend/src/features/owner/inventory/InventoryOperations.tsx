import { useState, type FormEvent } from 'react'
import { Plus } from 'lucide-react'
import { type RecordConfig, type RecordRow, RecordCollection } from '../records/RecordCollection'
import { useAction, errorText, useRead, money } from '../../../shared/api/client'
import { Field, Select, Button, Spinner, Empty, Status, Dialog, statusText } from '../../../shared/ui'
import { type Cafe, dateLabel } from '../../../shared/models'

type Ingredient = { id:string; name:string; unit:string; unitCost:number; stock:number }
type Purchase = { id:string; number:string; status:string; supplierName:string; total:number; expectedDate?:string }
type PurchaseLine = { id:string; ingredientName:string; quantity:number|string; received:number|string; unit:string; unitCost:number }
type DraftLine = { key:string; ingredientId:string; quantity:string; unitCost:string }
const supplierConfig: RecordConfig = { path:'suppliers',noun:'supplier',create:'Add supplier',noRemove:true,
  fields:[{key:'name',label:'Supplier name',required:true},{key:'email',label:'Email'},{key:'phone',label:'Phone',kind:'tel'},
    {key:'notes',label:'Notes',kind:'textarea'},{key:'active',label:'Active supplier',kind:'boolean',initial:true}],
  columns:[{key:'name',label:'Supplier'},{key:'email',label:'Email'},{key:'phone',label:'Phone'},{key:'active',label:'Status',kind:'status'}] }
const movementsConfig: RecordConfig = { path:'stock-movements',noun:'movement',readOnly:true,fields:[],
  columns:[{key:'ingredientName',label:'Ingredient'},{key:'quantity',label:'Quantity'},{key:'unit',label:'Unit'},{key:'reason',label:'Reason',kind:'status'},
    {key:'memo',label:'Note'},{key:'createdAt',label:'Recorded',kind:'datetime'}] }
const batchConfig: RecordConfig = {path:'stock-batches',noun:'batch',readOnly:true,fields:[],
  columns:[{key:'ingredientName',label:'Ingredient'},{key:'lot',label:'Batch'},{key:'remaining',label:'Remaining'},
    {key:'unit',label:'Unit'},{key:'expiresOn',label:'Expires',kind:'date'}] }

function newLine(): DraftLine { return { key:crypto.randomUUID(),ingredientId:'',quantity:'',unitCost:'' } }

function PurchaseDraft({ catalog, suppliers, close }: {catalog:Ingredient[];suppliers:RecordRow[];close:()=>void}) {
  const [supplier,setSupplier] = useState('')
  const [lines,setLines] = useState<DraftLine[]>(() => [newLine()])
  const [error,setError] = useState('')
  const [act,{isLoading}] = useAction()
  function edit(key:string,next:Partial<DraftLine>) { setLines((list) => list.map((line) => line.key === key ? {...line,...next} : line)) }
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    try {
      await act({ path:'/owner/purchase-orders',body:{ supplierId:supplier,expectedDate:form.get('expected') || undefined,notes:form.get('notes'),
        lines:lines.map((line) => ({ ingredientId:line.ingredientId,quantity:Number(line.quantity),unitCost:Math.round(Number(line.unitCost)*100) })) } })
      close()
    } catch (failure) { setError(errorText(failure)) }
  }
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-grid"><Field label="Supplier"><Select value={supplier} onValueChange={setSupplier} ariaLabel="Supplier"
      options={suppliers.filter((entry) => entry.active).map((entry) => ({ value:entry.id,label:String(entry.name) }))}/></Field>
      <Field label="Expected delivery"><input name="expected" type="date"/></Field></div>
    {lines.map((line,index) => {
      const item = catalog.find((entry) => entry.id === line.ingredientId)
      return <fieldset className="record-options" key={line.key}>
        <legend>Ingredient {index+1}</legend>
        <div className="form-stack">
          <Select value={line.ingredientId} onValueChange={(ingredientId) => {
            const ingredient = catalog.find((entry) => entry.id === ingredientId)
            edit(line.key,{ ingredientId,unitCost:ingredient ? String(ingredient.unitCost/100) : '' })
          }} ariaLabel={`Ingredient ${index+1}`} options={catalog.map((ingredient) => ({ value:ingredient.id,label:ingredient.name,
            disabled:lines.some((other) => other.key !== line.key && other.ingredientId === ingredient.id) }))}/>
          <div className="form-grid"><Field label={item ? `Quantity (${item.unit})` : 'Quantity'}><input required type="number" min=".001" step=".001"
            value={line.quantity} onChange={(event) => edit(line.key,{quantity:event.target.value})}/></Field>
            <Field label={item ? `Cost per ${item.unit}` : 'Unit cost'}><input required type="number" min="0" step=".01" value={line.unitCost}
              onChange={(event) => edit(line.key,{unitCost:event.target.value})}/></Field></div>
          {lines.length>1 && <Button variant="ghost" size="sm" onClick={() => setLines((list) => list.filter((entry) => entry.key!==line.key))}>Remove ingredient</Button>}
        </div>
      </fieldset>
    })}
    <Button variant="secondary" size="sm" disabled={lines.length>=40} onClick={() => setLines((list) => [...list,newLine()])}><Plus size={15}/> Add ingredient</Button>
    <Field label="Notes"><textarea name="notes" maxLength={500}/></Field>
    {error && <p role="alert" className="form-error">{error}</p>}
    <div className="dialog-actions"><Button variant="secondary" onClick={close}>Cancel</Button>
      <Button type="submit" disabled={isLoading || !supplier || lines.some((line) => !line.ingredientId)}>Save draft</Button></div>
  </form>
}

function ReceiptEntry({ lines,submit,busy }: { lines:PurchaseLine[]; submit:(lines:object[])=>void;busy:boolean }) {
  return <form className="form-stack" onSubmit={(event) => {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const received = lines.map((line) => ({ lineId:line.id,quantity:Number(form.get(`qty-${line.id}`)),
      lot:String(form.get(`lot-${line.id}`) ?? '').trim() || 'Unlabelled',
      expiresOn:form.get(`exp-${line.id}`) || undefined })).filter((line) => line.quantity>0)
    if (received.length) submit(received)
  }}>
    {lines.filter((line) => Number(line.quantity)>Number(line.received)).map((line) => <fieldset key={line.id} className="record-options">
      <legend>{line.ingredientName}</legend><div className="form-grid">
        <Field label={`Received (${line.unit})`}><input type="number" name={`qty-${line.id}`} min="0" step=".001" max={Math.round((Number(line.quantity)-Number(line.received))*1000)/1000}/></Field>
        <Field label="Batch label"><input name={`lot-${line.id}`} maxLength={120}/></Field>
        <Field label="Expiry date"><input type="date" name={`exp-${line.id}`}/></Field>
      </div></fieldset>)}
    <Button disabled={busy} type="submit">Receive stock</Button>
  </form>
}

function PurchaseOrders({ cafe }: {cafe:Cafe}) {
  const [open,setOpen] = useState(false)
  const [selected,setSelected] = useState<string>()
  const [error,setError] = useState('')
  const [key,setKey] = useState('')
  const [act,{isLoading}] = useAction()
  const list = useRead<Purchase[]>('/owner/purchase-orders?limit=100')
  const catalog = useRead<Ingredient[]>(open ? '/owner/inventory?limit=250' : null)
  const suppliers = useRead<RecordRow[]>(open ? '/owner/suppliers?limit=250' : null)
  const path = selected ? `/owner/purchase-orders/${selected}` : null
  const details = useRead<Purchase & {lines:PurchaseLine[]}>(path)
  async function update(body:object,receive=false) {
    if (!path) return
    setError('')
    try {
      await act({ path:receive ? `${path}/receive` : path, method:receive ? 'POST' : 'PATCH',body })
      if (receive) setKey(crypto.randomUUID())
    } catch (failure) { setError(errorText(failure)) }
  }
  return <>
    <div className="module-toolbar"><span/><Button onClick={() => setOpen(true)}><Plus size={16}/> New purchase order</Button></div>
    {list.isLoading ? <Spinner/> : list.isError ? <Empty title="Purchase orders are unavailable"><Button onClick={() => void list.refetch()}>Try again</Button></Empty>
      : <div className="panel table-wrap"><table className="data-table"><thead><tr><th>Purchase order</th><th>Supplier</th><th>Expected</th><th>Status</th><th>Cost</th><th></th></tr></thead>
        <tbody>{list.data?.map((item) => <tr key={item.id}><td><strong>{item.number}</strong></td><td>{item.supplierName}</td>
          <td>{item.expectedDate ? dateLabel(item.expectedDate) : '—'}</td><td><Status value={item.status}/></td><td>{money(item.total,cafe.currency)}</td>
          <td><Button size="sm" variant="secondary" onClick={() => { setError('');setSelected(item.id);setKey(crypto.randomUUID()) }}>Open</Button></td></tr>)}</tbody>
      </table>{!list.data?.length && <Empty title="No purchase orders yet"/>}</div>}
    <Dialog open={open} onOpenChange={setOpen} title="New purchase order">{open && (catalog.isLoading || suppliers.isLoading ? <Spinner/> :
      <PurchaseDraft catalog={catalog.data ?? []} suppliers={suppliers.data ?? []} close={() => setOpen(false)}/>)}</Dialog>
    <Dialog open={Boolean(selected)} onOpenChange={(active) => { if (!active) setSelected(undefined) }} title={details.data?.number ?? 'Purchase order'}>
      {details.isLoading && <Spinner/>}
      {details.data && <div className="form-stack">
        <Status value={details.data.status}/>
        {details.data.lines.map((line) => <div className="summary-row" key={line.id}>
          <strong>{line.ingredientName}</strong><span>{line.received} of {line.quantity} {line.unit} received</span>
        </div>)}
        {details.data.status === 'draft' && <Button disabled={isLoading} onClick={() => void update({status:'ordered'})}>Mark ordered</Button>}
        {['ordered','partial'].includes(details.data.status) && <ReceiptEntry key={key} lines={details.data.lines} busy={isLoading}
          submit={(lines) => void update({lines,idempotencyKey:key},true)}/>}
        {['draft','ordered'].includes(details.data.status) && <Button variant="secondary" disabled={isLoading} onClick={() => void update({status:'cancelled'})}>Cancel purchase order</Button>}
      </div>}
      {(error || details.isError) && <p className="form-error" role="alert">{error || errorText(details.error)}</p>}
    </Dialog>
  </>
}

function StockMovements({ cafe }: {cafe:Cafe}) {
  const [open,setOpen] = useState(false)
  const [ingredient,setIngredient] = useState('')
  const [batch,setBatch] = useState('none')
  const [reason,setReason] = useState('wastage')
  const [error,setError] = useState('')
  const [act,{isLoading}] = useAction()
  const catalog = useRead<Ingredient[]>(open ? '/owner/inventory?limit=250' : null)
  const batches = useRead<RecordRow[]>(open ? '/owner/stock-batches?limit=250' : null)
  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setError('')
    try { await act({path:'/owner/stock-movements',body:{ ingredientId:ingredient,quantity:Number(form.get('quantity')),reason,
      batchId:batch==='none' || reason==='adjustment_in' ? undefined : batch,memo:form.get('memo') } }); setOpen(false) }
    catch (failure) { setError(errorText(failure)) }
  }
  return <>
    <div className="module-toolbar"><span/><Button onClick={() => { setError('');setIngredient('');setBatch('none');setOpen(true) }}>Record stock movement</Button></div>
    <RecordCollection cafe={cafe} config={movementsConfig}/>
    <Dialog open={open} onOpenChange={setOpen} title="Record stock movement">
      <form className="form-stack" onSubmit={submit}>
        <Field label="Ingredient"><Select value={ingredient} onValueChange={(value) => {setIngredient(value);setBatch('none')}}
          ariaLabel="Ingredient" options={(catalog.data ?? []).map((item) => ({value:item.id,label:`${item.name} (${item.unit})`}))}/></Field>
        <Field label="Movement reason"><Select value={reason} onValueChange={setReason} ariaLabel="Movement reason"
          options={['wastage','damaged','expired','supplier_return','adjustment_out','adjustment_in'].map((value) => ({value,label:statusText(value)}))}/></Field>
        {reason!=='adjustment_in' && <Field label="Batch"><Select value={batch} onValueChange={setBatch} ariaLabel="Batch"
          options={[{value:'none',label:'Automatic allocation'},...(batches.data ?? []).filter((item) => item.inventoryItemId===ingredient && Number(item.remaining)>0)
            .map((item) => ({value:item.id,label:`${item.lot} (${item.remaining} remaining)`}))]}/></Field>}
        <Field label="Quantity"><input name="quantity" type="number" required min=".001" step=".001"/></Field>
        <Field label="Note"><textarea name="memo" required minLength={2} maxLength={250}/></Field>
        {error && <p className="form-error" role="alert">{error}</p>}
        <Button type="submit" disabled={!ingredient || isLoading}>Save movement</Button>
      </form>
    </Dialog>
  </>
}

function InventoryForecast() {
  const forecast = useRead<{id:string;name:string;unit:string;stock:string;minimumStock:string;maximumStock?:string;sampleDays:number;
    daily:string|null;weekly:string|null;weekend:string|null;recommended:string|null;nextExpiry?:string}[]>('/owner/inventory-forecast')
  return <>
    {forecast.isLoading ? <Spinner/> : forecast.isError ? <Empty title="The forecast is unavailable"><Button onClick={() => void forecast.refetch()}>Try again</Button></Empty>
      : <div className="panel table-wrap"><table className="data-table">
        <thead><tr><th>Ingredient</th><th>Stock</th><th>Daily use</th><th>7-day use</th><th>Weekend use</th><th>Suggested purchase</th><th>Next expiry</th></tr></thead>
        <tbody>{forecast.data?.map((row) => <tr key={row.id}><td><strong>{row.name}</strong><small>{row.sampleDays} days with recorded consumption</small></td>
          <td>{row.stock} {row.unit} {Number(row.stock)<=Number(row.minimumStock) && <Status value="low"/>}
            {row.maximumStock != null && Number(row.stock)>Number(row.maximumStock) && <Status value="overstock"/>}</td>
          <td>{row.daily ?? 'Insufficient data'}</td><td>{row.weekly ?? '—'}</td><td>{row.weekend ?? '—'}</td><td>{row.recommended ?? '—'}</td>
          <td>{row.nextExpiry ? dateLabel(row.nextExpiry) : '—'}</td></tr>)}</tbody>
      </table>{!forecast.data?.length && <Empty title="No inventory data yet"/>}</div>}
    <p className="muted">Estimates use the last 28 completed days of recorded ingredient consumption.</p>
  </>
}

export function InventoryOperations({ view,cafe }: {view:string;cafe:Cafe}) {
  if (view==='suppliers') return <RecordCollection cafe={cafe} config={supplierConfig}/>
  if (view==='purchases') return <PurchaseOrders cafe={cafe}/>
  if (view==='batches') return <RecordCollection cafe={cafe} config={batchConfig}/>
  if (view==='movements') return <StockMovements cafe={cafe}/>
  return <InventoryForecast/>
}
