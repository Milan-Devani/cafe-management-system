import { useState, type FormEvent } from 'react'
import { type Cafe, dateLabel } from '../../../shared/models'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { Spinner, Empty, Button, Field } from '../../../shared/ui'

type Totals = {receivedCash:number;refundedCash:number;otherCashIncome:number}
type Closing = Totals & {id:string;serviceDate:string;openingFloat:number;cashPaidOut:number;countedCash:number;expectedCash:number;difference:number;staffName:string}

export function CashRegister({ cafe }:{cafe:Cafe}) {
  const register=useRead<{today:string;totals:Totals;records:Closing[]}>('/owner/cash-register')
  const [act,{isLoading}]=useAction()
  const [error,setError]=useState('')
  async function close(event:FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!register.data) return
    const data=new FormData(event.currentTarget)
    const cents=(key:string) => Math.round(Number(data.get(key))*100)
    setError('')
    try { await act({path:'/owner/cash-register/close',body:{serviceDate:register.data.today, openingFloat:cents('openingFloat'),
      cashPaidOut:cents('cashPaidOut'),countedCash:cents('countedCash'),notes:data.get('notes')}}) }
    catch (failure) { setError(errorText(failure)) }
  }
  if (register.isLoading) return <Spinner/>
  if (!register.data) return <Empty title="Cash register is unavailable"><Button onClick={()=>void register.refetch()}>Try again</Button></Empty>
  const { today,totals,records }=register.data
  const closed=records.find((entry)=>entry.serviceDate===today)
  const inflows=totals.receivedCash+totals.otherCashIncome-totals.refundedCash
  const lateActivity=closed ? inflows-(closed.receivedCash+closed.otherCashIncome-closed.refundedCash) : 0
  return <>
    <div className="panel editing-panel form-stack">
      <h2>{dateLabel(today,{ day:'numeric',month:'long',year:'numeric' })}</h2>
      <div className="summary-row"><span>Cash payments</span><strong>{money(totals.receivedCash,cafe.currency)}</strong></div>
      <div className="summary-row"><span>Other cash income</span><strong>{money(totals.otherCashIncome,cafe.currency)}</strong></div>
      <div className="summary-row"><span>Cash refunds</span><strong>{money(totals.refundedCash,cafe.currency)}</strong></div>
      {closed ? <div className="form-stack"><p>Closing count saved by {closed.staffName}.</p>
        {lateActivity!==0 && <p className="muted">{money(lateActivity,cafe.currency)} net cash activity was recorded after the closing snapshot.</p>}</div>
        : <form className="form-stack" onSubmit={close}>
          <div className="form-grid"><Field label="Opening cash float"><input required type="number" min="0" step=".01" name="openingFloat" defaultValue="0"/></Field>
            <Field label="Other cash paid out"><input required type="number" min="0" step=".01" name="cashPaidOut" defaultValue="0"/></Field>
            <Field label="Cash counted in drawer"><input required type="number" min="0" step=".01" name="countedCash"/></Field>
            <Field label="Closing notes"><input name="notes" maxLength={400}/></Field></div>
          {error && <p role="alert" className="form-error">{error}</p>}
          <div className="dialog-actions"><Button type="submit" disabled={isLoading}>Save closing count</Button></div>
        </form>}
    </div>
    <section className="panel report-breakdown">
      <div className="panel-heading"><h2>Previous closing counts</h2></div>
      {records.length ? <div className="table-wrap"><table className="data-table"><thead><tr><th>Date</th><th>Expected</th><th>Counted</th><th>Difference</th><th>Staff</th></tr></thead>
        <tbody>{records.map((entry)=><tr key={entry.id}>
          <td>{dateLabel(entry.serviceDate)}</td><td>{money(entry.expectedCash,cafe.currency)}</td><td>{money(entry.countedCash,cafe.currency)}</td>
          <td>{money(entry.difference,cafe.currency)}</td><td>{entry.staffName}</td>
        </tr>)}</tbody></table></div> : <Empty title="No closing counts yet"/>}
    </section>
  </>
}
