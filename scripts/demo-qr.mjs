import { mkdir, writeFile } from 'node:fs/promises'
import QRCode from 'qrcode'

const origin = new URL(process.argv[2] || 'http://localhost:5173')
const tables = Array.from({ length: 8 }, (_, index) => String(index + 1).padStart(2, '0'))
const signs = await Promise.all(tables.map(async (table) => {
  const address = new URL(`/menu/demo-ember-oak-t${table}`, origin).href
  const qr = await QRCode.toDataURL(address, { width: 350, margin: 3 })
  return `<article><h2>Ember &amp; Oak</h2><p>Table ${table}</p><img src="${qr}" alt="Ordering QR for Table ${table}"><strong>Scan to order</strong></article>`
}))
const document = `<!doctype html>
<html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Ember &amp; Oak printable demo QR codes</title>
<style>
:root { color: #39271f; background: #fffdf9; font-family: system-ui, sans-serif; }
main { display: grid; grid-template-columns: repeat(auto-fit, minmax(230px,1fr)); gap: 1rem; max-width: 900px; margin: 1rem auto; padding: 1rem; }
h1 { grid-column: 1 / -1; margin: 0; }
article { break-inside: avoid; text-align: center; border: 1px solid #ab9789; border-radius: 10px; padding: 1rem; }
article h2 { font-family: Georgia, serif; margin: 0; }
article p { margin: .25rem 0; }
img { display: block; width: min(100%, 180px); margin: .5rem auto; }
@media print { main { grid-template-columns: repeat(2,1fr); } }
</style>
<main><h1>Printable demo QR codes</h1>${signs.join('')}</main></html>`
await mkdir(new URL('../docs/', import.meta.url), { recursive: true })
await writeFile(new URL('../docs/demo-qr.html', import.meta.url), document, 'utf8')
