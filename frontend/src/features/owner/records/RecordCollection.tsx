import { Trash2, Plus, Download, Coffee, Ellipsis } from 'lucide-react'
import { useState, type FormEvent, useEffect } from 'react'
import { type Cafe, dateLabel, timeLabel } from '../../../shared/models'
import { money, useStaffToken, useRead, apiBase, errorText, useAction } from '../../../shared/api/client'
import { Field, Button, Select, Spinner, Search, Empty, Status, ActionMenu, Dialog } from '../../../shared/ui'

export type RecordRow = { id: string } & Record<string, unknown>
type Choices = [string, string][]
type Kind = 'text' | 'password' | 'number' | 'money' | 'textarea' | 'boolean' | 'select' | 'list' | 'options' | 'url' | 'date' | 'datetime' | 'tel'
type Column = { key: string; label: string; kind?: 'money' | 'date' | 'datetime' | 'status' | 'yesno' | 'image'; values?: Choices }
type EditField = { key: string; label: string; kind?: Kind; required?: boolean; options?: Choices; initial?: string | number | boolean; min?: number; step?: number; createOnly?: boolean; editOnly?: boolean }
type Choice = { id: string; name: string; price: number }
export type RecordConfig = {
  path: string
  noun: string
  create?: string
  archive?: boolean
  readOnly?: boolean
  detail?: boolean
  duplicate?: boolean
  noRemove?: boolean
  noSearch?: boolean
  fields: EditField[]
  columns: Column[]
  filter?: { field: string; label: string; options: Choices }
}

const pageSize = 25

export function downloadCsv(name: string, rows: unknown[][]) {
  const csv = rows.map((row) => row.map((value) => {
    let entry = String(value ?? '')
    if (typeof value === 'string' && /^[\t\r\n ]*[=+\-@]/.test(entry)) entry = "'" + entry
    return '"' + entry.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.download = name
  link.href = url
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1500)
}

function display(column: Column, row: RecordRow, cafe: Cafe): string {
  const value = row[column.key]
  if (value == null) return '—'
  if (column.kind === 'money') return money(Number(value), cafe.currency)
  if (column.kind === 'date') return dateLabel(String(value))
  if (column.kind === 'datetime') return `${dateLabel(String(value))}, ${timeLabel(String(value), cafe.timezone)}`
  if (column.kind === 'yesno') return value ? 'Opted in' : 'No consent'
  return column.values?.find(([id]) => id === value)?.[1] ?? String(value)
}

function OptionEditor({ label, value, onChange }: { label: string; value: Choice[]; onChange: (value: Choice[]) => void }) {
  const update = (id: string, change: Partial<Choice>) => onChange(value.map((choice) => choice.id === id ? { ...choice, ...change } : choice))
  return <fieldset className="record-options">
    <legend>{label}</legend>
    {value.map((choice) => <div className="record-option" key={choice.id}>
      <Field label="Name"><input required value={choice.name} onChange={(event) => update(choice.id, { name: event.target.value })} /></Field>
      <Field label="Extra price"><input type="number" min="0" step=".01" required value={choice.price / 100} onChange={(event) => update(choice.id, { price: Math.round(Number(event.target.value) * 100) })} /></Field>
      <Button variant="ghost" size="icon" aria-label={`Remove ${choice.name || 'option'}`} onClick={() => onChange(value.filter((option) => option.id !== choice.id))}><Trash2 size={16} /></Button>
    </div>)}
    <Button variant="secondary" size="sm" disabled={value.length >= 20} onClick={() => onChange([...value, { id: crypto.randomUUID(), name: '', price: 0 }])}><Plus size={14} /> Add option</Button>
  </fieldset>
}

function dateTimeInput(value: unknown) {
  if (!value) return ''
  const date = new Date(String(value))
  return Number.isNaN(date.getTime()) ? '' : new Date(date.getTime() - date.getTimezoneOffset() * 60_000).toISOString().slice(0,16)
}

function Editor({ config, row, edit, saving, error, onClose, onSave }: {
  config: RecordConfig; row?: RecordRow; edit: boolean; saving: boolean; error: string;
  onClose: () => void; onSave: (data: Record<string, unknown>) => void;
}) {
  const fields = config.fields.filter((field) => !(edit && field.createOnly) && !(!edit && field.editOnly))
  const [values, setValues] = useState<Record<string, unknown>>(() => Object.fromEntries(fields.map((field) => [field.key, row?.[field.key] ?? field.initial])))
  const set = (key: string, value: unknown) => setValues((old) => ({ ...old, [key]: value }))
  const staffToken = useStaffToken()
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const health = useRead<{ demo: boolean }>('/health', 'public')
  async function upload(file?: File) {
    if (!file) return
    setUploading(true)
    setUploadError('')
    try {
      if (file.size > 5 * 1024 * 1024) throw new Error('Choose a photo under 5 MB.')
      const result = await fetch(`${apiBase}/owner/menu-image`, {
        method: 'POST', headers: { Authorization: `Bearer ${staffToken}`, 'Content-Type': file.type }, body: file,
      })
      const response = await result.json()
      if (!result.ok) throw new Error(errorText(response))
      set('imageUrl', response.imageUrl)
    } catch (failure) {
      setUploadError(errorText(failure))
    } finally { setUploading(false) }
  }
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const data: Record<string, unknown> = {}
    for (const field of fields) {
      const raw = String(form.get(field.key) ?? '').trim()
      if (field.kind === 'select') {
        if (values[field.key]) data[field.key] = values[field.key]
        else if (field.required) return
      } else if (field.kind === 'options') data[field.key] = values[field.key] ?? []
      else if (field.kind === 'boolean') data[field.key] = form.has(field.key)
      else if (field.kind === 'money') data[field.key] = Math.round(Number(raw) * 100)
      else if (field.kind === 'number') data[field.key] = Number(raw)
      else if (field.kind === 'list') data[field.key] = raw.split(',').map((part) => part.trim()).filter(Boolean)
      else if (field.kind === 'url') data[field.key] = raw || null
      else if (field.kind === 'datetime') data[field.key] = raw ? new Date(raw).toISOString() : null
      else if (raw || !['date', 'tel'].includes(field.kind || '')) data[field.key] = raw
    }
    onSave(data)
  }
  return <form className="form-stack" onSubmit={submit}>
    <div className="form-grid record-fields">
      {fields.map((field) => {
        const value = values[field.key]
        if (field.kind === 'options') return <OptionEditor key={field.key} label={field.label} value={(value as Choice[]) || []} onChange={(options) => set(field.key, options)} />
        if (field.kind === 'boolean') return <label className="check-line" key={field.key}><input type="checkbox" name={field.key} defaultChecked={!!value} /> {field.label}</label>
        if (field.kind === 'select') return <Field label={field.label} key={field.key}><Select value={String(value || '')} ariaLabel={field.label} onValueChange={(next) => set(field.key, next)} options={(field.options ?? []).map(([id,label]) => ({ value: id, label }))} /></Field>
        if (field.kind === 'textarea') return <Field label={field.label} key={field.key}><textarea name={field.key} defaultValue={String(value ?? '')} required={field.required} /></Field>
        if (field.key === 'imageUrl') return <div className="form-stack" key={field.key}>
          <Field label={field.label}><input name={field.key} value={String(value ?? '')} onChange={(event) => set(field.key, event.target.value)} /></Field>
          {health.data?.demo === false && <Field label={uploading ? 'Uploading photo…' : 'Upload photo'}><input type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading} onChange={(event) => void upload(event.target.files?.[0])} /></Field>}
          {uploadError && <p className="form-error" role="alert">{uploadError}</p>}
        </div>
        const numeric = field.kind === 'money' || field.kind === 'number'
        const defaults = field.kind === 'money' && value != null ? Number(value) / 100 : field.kind === 'datetime' ? dateTimeInput(value) : field.kind === 'date' ? String(value ?? '').slice(0,10) : Array.isArray(value) ? value.join(', ') : String(value ?? '')
        return <Field label={field.label} key={field.key}><input name={field.key} type={numeric ? 'number' : field.kind === 'datetime' ? 'datetime-local' : field.kind === 'url' || field.kind === 'list' ? 'text' : field.kind || 'text'} defaultValue={defaults}
          required={field.required} minLength={field.kind === 'password' ? 8 : undefined} autoComplete={field.kind === 'password' ? 'new-password' : undefined}
          step={numeric ? field.step ?? (field.kind === 'money' ? '.01' : '1') : undefined} min={numeric ? field.min ?? 0 : undefined} /></Field>
      })}
    </div>
    {error && <div className="message-box" role="alert">{error}</div>}
    <div className="dialog-actions"><Button variant="secondary" onClick={onClose}>Cancel</Button><Button type="submit" disabled={saving || uploading || fields.some((field) => field.kind === 'select' && field.required && !values[field.key])}>{saving ? <Spinner /> : 'Save'}</Button></div>
  </form>
}

function CustomerDetail({ id, cafe }: { id: string; cafe: Cafe }) {
  const query = useRead<{ profile: RecordRow; orders: RecordRow[]; visits: RecordRow[]; ledger: RecordRow[]; feedback: RecordRow[] }>(`/owner/customers/${id}`)
  if (query.isLoading) return <Spinner />
  if (!query.data) return <p className="form-error">{errorText(query.error)}</p>
  const { profile, orders, visits, ledger, feedback } = query.data
  return <div className="form-stack customer-detail">
    <div><strong>{String(profile.phone ?? '—')}</strong><p className="muted">{String(profile.email ?? 'No email on file')}</p></div>
    <div className="summary-row"><span>Completed visits</span><strong>{String(profile.visits ?? 0)}</strong></div>
    <div className="summary-row"><span>Loyalty balance</span><strong>{String(profile.points ?? 0)} points</strong></div>
    <div><h3>Recent visits & orders</h3>{orders.slice(0,6).map((order) => <div className="summary-row" key={order.id}><span>{String(order.number)} · {dateLabel(String(order.createdAt))}</span><span>{money(Number(order.total), cafe.currency)}</span></div>)}{!orders.length && <p className="muted">No orders recorded.</p>}{visits.length > 0 && <small className="muted">{visits.length} recorded sessions</small>}</div>
    <div><h3>Loyalty activity</h3>{ledger.slice(0,6).map((entry) => <div key={entry.id} className="summary-row"><span>{String(entry.reason ?? entry.kind ?? 'Points')}</span><strong>{String(entry.points ?? entry.delta ?? '')}</strong></div>)}{!ledger.length && <p className="muted">No loyalty activity.</p>}</div>
    <div><h3>Guest feedback</h3>{feedback.slice(0,6).map((entry) => <p key={entry.id}>{String(entry.comments ?? entry.notes ?? entry.rating ?? '')}</p>)}{!feedback.length && <p className="muted">No feedback submitted.</p>}</div>
  </div>
}

export function RecordCollection({ config, cafe }: { config: RecordConfig; cafe: Cafe }) {
  const [term, setTerm] = useState('')
  const [search, setSearch] = useState('')
  const [filter, setFilter] = useState('all')
  const [page, setPage] = useState(0)
  const [dialog, setDialog] = useState<{ mode: 'create' | 'edit' | 'duplicate' | 'remove' | 'detail'; row?: RecordRow }>()
  const [error, setError] = useState('')
  const [write, { isLoading: saving }] = useAction()
  useEffect(() => {
    const id = setTimeout(() => { setSearch(term.trim()); setPage(0) }, 250)
    return () => clearTimeout(id)
  }, [term])
  const query = useRead<RecordRow[]>(`/owner/${config.path}?limit=${pageSize + 1}&offset=${page * pageSize}&search=${encodeURIComponent(config.noSearch ? '' : search)}`)
  const raw = query.data ?? []
  const rows = raw.slice(0, pageSize).filter((row) => !config.filter || filter === 'all' || row[config.filter.field] === filter)
  function open(mode: NonNullable<typeof dialog>['mode'], row?: RecordRow) {
    setError('')
    setDialog({ mode, row })
  }
  async function save(body?: Record<string, unknown>) {
    if (!dialog) return
    const update = dialog.mode === 'edit' || dialog.mode === 'remove'
    try {
      setError('')
      await write({ path: `/owner/${config.path}${update ? '/' + dialog.row?.id : ''}`, method: dialog.mode === 'remove' ? 'DELETE' : dialog.mode === 'edit' ? 'PATCH' : 'POST', body })
      if (dialog.mode === 'remove' && raw.length === 1 && page > 0) setPage(page - 1)
      setDialog(undefined)
    } catch (failure) { setError(errorText(failure)) }
  }
  const edit = dialog?.mode === 'edit'
  const remove = dialog?.mode === 'remove'
  const detail = dialog?.mode === 'detail'
  const title = detail ? String(dialog.row?.name || 'Customer') : remove ? `${config.archive ? 'Archive' : 'Remove'} ${config.noun}` : edit ? `Edit ${config.noun}` : config.create || `Add ${config.noun}`
  return <>
    <div className="module-toolbar">
      {!config.noSearch ? <Search value={term} onChange={setTerm} placeholder={`Find ${config.noun === 'category' ? 'a category' : config.noun + ' records'}`} /> : <span />}
      <div className="page-actions">
        {config.filter && <Select value={filter} onValueChange={setFilter} ariaLabel={config.filter.label} options={[{ value: 'all', label: config.filter.label }, ...config.filter.options.map(([value,label]) => ({ value,label }))]} />}
        <Button aria-label="Export current page to CSV" variant="secondary" disabled={!rows.length} onClick={() => downloadCsv(`${config.path}.csv`, [config.columns.map((column) => column.label), ...rows.map((row) => config.columns.map((column) => display(column, row, cafe)))])}><Download size={16} /> Export CSV</Button>
        {!config.readOnly && <Button onClick={() => open('create')}><Plus size={16} />{config.create || `Add ${config.noun}`}</Button>}
      </div>
    </div>
    {query.isLoading || (query.isFetching && !query.data) ? <div className="skeleton" role="status" aria-label="Loading records" /> : query.isError ? <div className="panel"><Empty title={errorText(query.error)}><Button variant="secondary" onClick={query.refetch}>Try again</Button></Empty></div> :
      <div className="panel table-wrap">{rows.length ? <table className="data-table"><thead><tr>{config.columns.map((column) => <th key={column.key}>{column.label}</th>)}{(!config.readOnly || config.detail) && <th>Actions</th>}</tr></thead><tbody>
        {rows.map((row) => <tr key={row.id}>{config.columns.map((column) => <td key={column.key} className={column.kind === 'money' ? 'money-cell' : undefined}>
          {column.kind === 'status' ? <Status value={typeof row[column.key] === 'boolean' ? row[column.key] ? 'active' : 'inactive' : String(row[column.key] ?? '')} /> :
            column.kind === 'image' ? <span className="item-cell">{row.imageUrl ? <img className="photo-mini" src={String(row.imageUrl)} alt="" loading="lazy" /> : <span className="photo-mini best-fallback"><Coffee size={18} /></span>}<strong>{display(column,row,cafe)}</strong></span> :
            display(column,row,cafe)}
        </td>)}{(!config.readOnly || config.detail) && <td><div className="inline-actions">
          {config.detail && <Button variant="ghost" size="sm" onClick={() => open('detail', row)}>View profile</Button>}
          {!config.readOnly && <><Button variant="ghost" size="sm" onClick={() => open('edit', row)}>Edit</Button>{(!config.noRemove || config.duplicate) &&
            <ActionMenu trigger={<Button variant="ghost" size="sm" aria-label={`Other actions for ${row.name || config.noun}`}><Ellipsis size={17} /></Button>} items={[
              ...(config.duplicate ? [{ label: 'Duplicate', action: () => open('duplicate', row) }] : []),
              ...(!config.noRemove ? [{ label: config.archive ? 'Archive' : 'Remove', action: () => open('remove', row), danger: true }] : []),
            ]} />}</>}
        </div></td>}</tr>)}
      </tbody></table> : <Empty title="No matching records" />}</div>}
    {(page > 0 || raw.length > pageSize) && <div className="record-pagination"><Button variant="secondary" size="sm" onClick={() => setPage(page - 1)} disabled={!page}>Previous</Button><span>Page {page + 1}</span><Button variant="secondary" size="sm" onClick={() => setPage(page + 1)} disabled={raw.length <= pageSize}>Next</Button></div>}
    <Dialog open={!!dialog} onOpenChange={(value) => { if (!value) setDialog(undefined) }} title={title}>
      {dialog && (detail && dialog.row ? <CustomerDetail id={dialog.row.id} cafe={cafe} /> : remove ? <>
        <p>{config.archive ? 'Guests and staff will no longer be able to select this entry.' : 'Remove this entry from the café records?'}</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions"><Button variant="secondary" onClick={() => setDialog(undefined)}>Cancel</Button><Button variant="destructive" disabled={saving} onClick={() => save()}>{saving ? <Spinner /> : title}</Button></div>
      </> : <Editor key={`${dialog.mode}:${dialog.row?.id || 'new'}`} config={config} row={dialog.row} edit={edit} saving={saving} error={error} onClose={() => setDialog(undefined)} onSave={save} />)}
    </Dialog>
  </>
}
