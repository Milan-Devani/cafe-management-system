import { useState } from 'react'
import type { StaffSession } from '../../../shared/models'
import { type RecordConfig, RecordCollection } from '../records/RecordCollection'
import { statusText } from '../../../shared/ui'
import { SwitchTabs } from '../OwnerControls'
import { OwnerPayments } from './OwnerPayments'

export function Finances({ session }: { session: StaffSession }) {
  const cafe = session.cafe
  const [view, setView] = useState('expenses')
  const expenses: RecordConfig = { path: 'expenses', noun: 'expense', create: 'Add expense', fields: [
    { key: 'category', label: 'Expense category', required: true }, { key: 'amount', label: 'Amount', kind: 'money', min: .01, required: true },
    { key: 'spentAt', label: 'Date paid', kind: 'date', initial: new Date().toISOString().slice(0,10) }, { key: 'description', label: 'Description', kind: 'textarea' },
  ], columns: [{ key: 'category', label: 'Expense' }, { key: 'description', label: 'Description' }, { key: 'spentAt', label: 'Paid on', kind: 'date' }, { key: 'amount', label: 'Amount', kind: 'money' }] }
  const income:RecordConfig={ path:'income',noun:'income record',create:'Add other income',
    fields:[{key:'category',label:'Income category',required:true},{key:'description',label:'Description',required:true},
      {key:'amount',label:'Amount',kind:'money',min:.01,required:true},{key:'earnedAt',label:'Date received',kind:'date',required:true},
      {key:'method',label:'Method',kind:'select',options:['cash','upi','card','bank_transfer'].map((method)=>[method,statusText(method)]),initial:'cash'}],
    columns:[{key:'category',label:'Category'},{key:'description',label:'Description'},{key:'earnedAt',label:'Date',kind:'date'},
      {key:'method',label:'Method',kind:'status'},{key:'amount',label:'Amount',kind:'money'}] }
  return <><SwitchTabs value={view} onChange={setView} tabs={[['expenses','Expenses'],['income','Other income'],['payments','Payments & refunds']]} />
    {view === 'payments' ? <OwnerPayments session={session} /> : <RecordCollection key={view} config={view === 'expenses' ? expenses : income} cafe={cafe} />}</>
}
