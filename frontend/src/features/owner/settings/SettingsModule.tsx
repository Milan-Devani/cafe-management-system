import { useState, type FormEvent } from 'react'
import type { StaffSession, Cafe } from '../../../shared/models'
import { useRead, useAction, errorText, money } from '../../../shared/api/client'
import { SwitchTabs, DataState } from '../OwnerControls'
import { RecordCollection, type RecordConfig } from '../records/RecordCollection'
import { Field, Select, Button, Spinner, statusText } from '../../../shared/ui'
import { WhatsappLink } from './WhatsappLink'

export function SettingsModule({ session }: { session: StaffSession }) {
  const [tab, setTab] = useState('settings')
  const [provider, setProvider] = useState<string>()
  const entity = useRead<Cafe & { taxBps: number }>('/owner/settings')
  const [save, { isLoading }] = useAction()
  const [feedback, setFeedback] = useState<{ error: boolean; message: string }>()
  async function update(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    setFeedback(undefined)
    try {
      await save({ path: '/owner/settings', method: 'PATCH', body: {
        name: String(form.get('name')), description: String(form.get('description')), logoUrl: String(form.get('logoUrl') || '') || null,
        taxBps: Math.round(Number(form.get('tax')) * 100),
        settings: { ...entity.data?.settings,
          welcomeMessage: String(form.get('welcomeMessage')), emailRequired: form.get('emailRequired') === 'on',
          loyaltyEnabled: form.get('loyaltyEnabled') === 'on', pointsPerHundred: Number(form.get('pointsPerHundred')),
          pointValue: Math.round(Number(form.get('pointValue')) * 100),
          partialPayments: form.get('partialPayments') === 'on',
          onlinePaymentProvider: provider ?? entity.data?.settings?.onlinePaymentProvider ?? 'disabled',
          takeawayEnabled: form.get('takeawayEnabled') === 'on',
          deliveryEnabled: form.get('deliveryEnabled') === 'on',
          reactivationEnabled: form.get('reactivationEnabled') === 'on',
        },
      } })
      setFeedback({ error: false, message: 'Café settings saved.' })
    } catch (error) { setFeedback({ error: true, message: errorText(error) }) }
  }
  return <>
    {session.user.role === 'owner' && <SwitchTabs value={tab} onChange={setTab} tabs={[['settings','Business details'],['staff','Staff accounts'],['whatsapp','WhatsApp']]} />}
    {tab === 'whatsapp' && session.user.role === 'owner' ? <WhatsappLink /> : tab === 'staff' ? <RecordCollection cafe={session.cafe} config={staffConfig} /> :
      <DataState loading={entity.isLoading} error={entity.error} retry={entity.refetch}>
        {entity.data && <form className="panel editing-panel form-stack" onSubmit={update}>
          <h2>Business details</h2>
          <div className="form-grid">
            <Field label="Café name"><input name="name" defaultValue={entity.data.name} required /></Field>
            <Field label="Logo URL"><input name="logoUrl" type="url" defaultValue={entity.data.logoUrl} /></Field>
            <Field label="Description"><textarea name="description" defaultValue={entity.data.description} /></Field>
            <Field label="Guest menu welcome message"><textarea name="welcomeMessage" defaultValue={String(entity.data.settings?.welcomeMessage ?? '')} /></Field>
            <Field label="Tax percentage"><input name="tax" type="number" min="0" max="100" step=".01" defaultValue={(entity.data.taxBps ?? 0) / 100} /></Field>
            <Field label={`Points per ${money(10000,entity.data.currency)} spent`}><input name="pointsPerHundred" type="number" min="0" max="1000" defaultValue={Number(entity.data.settings?.pointsPerHundred ?? 10)} /></Field>
            <Field label="Redemption value per point"><input name="pointValue" type="number" min="0" max="100" step=".01" defaultValue={Number(entity.data.settings?.pointValue ?? 100) / 100} /></Field>
            <Field label="Online checkout"><Select value={provider ?? String(entity.data.settings?.onlinePaymentProvider ?? 'disabled')} onValueChange={setProvider}
              ariaLabel="Online checkout" options={[{ value: 'disabled', label: 'Disabled' }, { value: 'razorpay', label: 'Razorpay' }, { value: 'cashfree', label: 'Cashfree' }]} /></Field>
          </div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="emailRequired" defaultChecked={!!entity.data.settings?.emailRequired} /> Require guest email</label><label className="inline-actions"><input type="checkbox" name="loyaltyEnabled" defaultChecked={entity.data.settings?.loyaltyEnabled !== false} /> Award loyalty points</label></div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="partialPayments" defaultChecked={entity.data.settings?.partialPayments !== false} /> Allow partial payments</label><label className="inline-actions"><input type="checkbox" name="reactivationEnabled" defaultChecked={entity.data.settings?.reactivationEnabled !== false} /> Run active reactivation campaigns</label></div>
          <div className="form-grid"><label className="inline-actions"><input type="checkbox" name="takeawayEnabled" defaultChecked={entity.data.settings?.takeawayEnabled !== false} /> Accept pickup orders</label><label className="inline-actions"><input type="checkbox" name="deliveryEnabled" defaultChecked={entity.data.settings?.deliveryEnabled === true} /> Accept delivery orders</label></div>
          {feedback && <p className={feedback.error ? 'form-error' : 'muted'} role="status">{feedback.message}</p>}
          {session.user.role === 'owner' && <div className="dialog-actions"><Button type="submit" disabled={isLoading}>{isLoading ? <Spinner /> : 'Save settings'}</Button></div>}
        </form>}
      </DataState>}
  </>
}

const staffConfig: RecordConfig = {
  path: 'staff', noun: 'staff account', create: 'Add staff', noRemove: true, noSearch: true, fields: [
    { key: 'name', label: 'Name', required: true },
    { key: 'email', label: 'Email', required: true, createOnly: true },
    { key: 'password', label: 'Password', kind: 'password', required: true, createOnly: true },
    { key: 'role', label: 'Role', kind: 'select', required: true, options: ['owner','manager','kitchen','chef','waiter','cashier','accountant','inventory','delivery','marketing'].map((role) => [role,statusText(role)]) },
    { key: 'active', label: 'Account active', kind: 'boolean', initial: true, editOnly: true },
  ],
  columns: [{ key: 'name', label: 'Name' }, { key: 'email', label: 'Email' }, { key: 'role', label: 'Role', kind: 'status' }, { key: 'active', label: 'Access', kind: 'status' }],
}
