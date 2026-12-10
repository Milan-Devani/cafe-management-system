import { createHmac, randomUUID } from 'node:crypto'
import request from 'supertest'
import { afterAll, beforeAll, expect, it, vi } from 'vitest'
import type { Database } from '../server/data.js'
import { configuredPaymentProvider, verifiedPaymentSignature } from '../server/payment-providers.js'

let db:Database
let app:typeof import('../server/index.js').app
let owner:string
let kitchen:string
let item:{id:string;price:number}
const cafe='ember-oak'
const cafeId='11111111-1111-4111-8111-111111111111'
const password='EmberOakDemo!'
const headers=(value:string) => `Bearer ${value}`

async function login(email:string) {
  const reply=await request(app).post('/api/auth/login').send({email,password}).expect(200)
  return reply.body.token as string
}
async function guest(phone:string,context:object) {
  const challenge=await request(app).post('/api/auth/otp/request').send({...context,phone,name:'Test Guest'}).expect(201)
  const verified=await request(app).post('/api/auth/otp/verify').send({challengeId:challenge.body.challengeId,code:'0000'}).expect(200)
  return headers(verified.body.token)
}
async function cook(id:string) {
  for (const status of ['accepted','preparing','ready']) {
    await request(app).patch(`/api/kitchen/orders/${id}`).set('Authorization',kitchen).send({status}).expect(200)
  }
}
const draft=()=>({idempotencyKey:randomUUID(),items:[{itemId:item.id,quantity:1}]})

beforeAll(async () => {
  vi.stubEnv('DEMO_DATABASE_PATH',':memory:')
  vi.stubEnv('DATABASE_URL','')
  vi.stubEnv('ENABLE_DEMO','true')
  vi.stubEnv('OTP_PROVIDER','mock')
  vi.stubEnv('MOCK_OTP_CODE','0000')
  db=(await import('../server/data.js')).db
  app=(await import('../server/index.js')).app
  owner=headers(await login('owner@emberoak.demo'))
  kitchen=headers(await login('kitchen@emberoak.demo'))
  item=(await request(app).get('/api/public/menu').expect(200)).body.items.find((row:{name:string})=>row.name==='Butter Croissant')
},30_000)
afterAll(async () => {
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  await db?.close()
})

it('prices and reconciles a hosted Razorpay checkout and records one refund',async () => {
  vi.stubEnv('RAZORPAY_KEY_ID','rzp_test_fixture')
  vi.stubEnv('RAZORPAY_KEY_SECRET','fixture-key')
  vi.stubEnv('RAZORPAY_WEBHOOK_SECRET','fixture-webhook')
  let gatewayOrder: {reference_id:string;currency:string;amount:number}|undefined
  let captured=0
  let refundCalls=0
  const gateway = vi.fn<typeof fetch>(async (resource,options) => {
    const path=new URL(String(resource)).pathname
    if (path==='/v1/payment_links' && options?.method==='POST') {
      gatewayOrder=JSON.parse(String(options.body))
      return Response.json({...gatewayOrder,id:'plink_fixture',short_url:'https://rzp.io/i/fixture',amount_paid:0,status:'created'})
    }
    if (path==='/v1/payment_links/plink_fixture' && gatewayOrder) {
      return Response.json({...gatewayOrder,id:'plink_fixture',short_url:'https://rzp.io/i/fixture',amount_paid:captured,status:captured ? 'paid' : 'created',
        payments:captured ? [{payment_id:'pay_fixture'}] : null})
    }
    if (path==='/v1/payments/pay_fixture/refund') {
      refundCalls++
      return Response.json({id:'rfnd_fixture',status:'processed'})
    }
    return new Response(null,{status:404})
  })
  vi.stubGlobal('fetch',gateway)
  try {
    await request(app).patch('/api/owner/settings').set('Authorization',owner).send({settings:{onlinePaymentProvider:'razorpay'}}).expect(200)
    const floor=await request(app).get('/api/owner/tables').set('Authorization',owner).expect(200)
    const table=floor.body.find((row:{status:string})=>row.status==='available')
    const seat=await request(app).post(`/api/owner/tables/${table.id}/seat`).set('Authorization',owner).send({guests:1}).expect(201)
    const sessionId=seat.body.session.id
    const context={qr:table.qrToken}
    const token=await guest('+919101001111',context)
    const order=await request(app).post('/api/customer/orders').set('Authorization',token).send({...context,...draft()}).expect(201)
    await cook(order.body.id)
    await request(app).patch(`/api/owner/orders/${order.body.id}`).set('Authorization',owner).send({status:'served'}).expect(200)
    const checkout=await request(app).post('/api/customer/checkout').set('Authorization',token).send(context).expect(201)
    expect(checkout.body.amount).toBe(order.body.total)
    expect(gatewayOrder?.amount).toBe(order.body.total)
    await request(app).post(`/api/owner/sessions/${sessionId}/payment`).set('Authorization',owner).send({idempotencyKey:randomUUID(),method:'cash'}).expect(409)
    captured=order.body.total+1
    await request(app).post(`/api/customer/checkout/${checkout.body.id}/reconcile`).set('Authorization',token).expect(409)
    const payload=JSON.stringify({event:'payment_link.paid',payload:{payment_link:{entity:{id:'plink_fixture'}}}})
    const signature=createHmac('sha256','fixture-webhook').update(payload).digest('hex')
    await request(app).post('/api/webhooks/payments/razorpay').set('Content-Type','application/json').send(payload).expect(401)
    captured=order.body.total
    for (const _attempt of [1,2]) await request(app).post('/api/webhooks/payments/razorpay').set('Content-Type','application/json')
      .set('x-razorpay-signature',signature).send(payload).expect(204)
    const rows=await db.query<{id:string}>("select id from payments where table_session_id=$1 and method='razorpay'",[sessionId])
    expect(rows.rows).toHaveLength(1)
    const data={amount:1000,reason:'Approved test return',idempotencyKey:randomUUID()}
    const path=`/api/owner/payments/${rows.rows[0].id}/refunds`
    expect((await request(app).post(path).set('Authorization',owner).send(data).expect(201)).body.status).toBe('completed')
    await request(app).post(path).set('Authorization',owner).send(data).expect(200)
    expect(refundCalls).toBe(1)
    await request(app).post(path).set('Authorization',owner).send({...data,idempotencyKey:randomUUID(),amount:captured}).expect(409)
  } finally { vi.unstubAllGlobals() }
},25_000)

it('validates delivery pricing, sends the order through the kitchen and restricts drivers to their assignments',async () => {
  await request(app).patch('/api/owner/settings').set('Authorization',owner).send({settings:{deliveryEnabled:true}}).expect(200)
  await request(app).post('/api/owner/delivery-zones').set('Authorization',owner).send({name:'Central',postalPrefix:'560',fee:2500,minimumOrder:1000}).expect(201)
  await request(app).get(`/api/public/delivery-quote?cafe=${cafe}&postalCode=110001`).expect(422)
  const quote=await request(app).get(`/api/public/delivery-quote?cafe=${cafe}&postalCode=560001`).expect(200)
  expect(quote.body.fee).toBe(2500)
  const context={channel:'delivery',cafe}
  const token=await guest('+919101002222',context)
  const order=await request(app).post('/api/customer/orders').set('Authorization',token).send({...draft(),...context,fulfillment:{address:'Test address 101',postalCode:'560001'}}).expect(201)
  expect(order.body.subtotal).toBe(item.price+2500)
  expect(order.body.source).toBe('delivery')
  const drivers=await db.query<{id:string}>(`insert into cafe_memberships (cafe_id,email,name,role,password_hash)
    select cafe_id,'driver@emberoak.demo','Demo Driver','delivery',password_hash from cafe_memberships where cafe_id=$1 and role='owner' returning id`,[cafeId])
  const driver=headers(await login('driver@emberoak.demo'))
  const ops=await request(app).get('/api/owner/fulfillment').set('Authorization',owner).expect(200)
  const entry=ops.body.find((row:{orderId:string})=>row.orderId===order.body.id)
  const path=`/api/owner/fulfillment/${entry.id}`
  expect((await request(app).get('/api/owner/fulfillment').set('Authorization',driver).expect(200)).body).toEqual([])
  await request(app).patch(path).set('Authorization',driver).send({status:'out_for_delivery'}).expect(404)
  await request(app).patch(path).set('Authorization',owner).send({driverId:drivers.rows[0].id}).expect(200)
  await cook(order.body.id)
  await request(app).patch(path).set('Authorization',driver).send({status:'out_for_delivery'}).expect(200)
  await request(app).patch(path).set('Authorization',driver).send({status:'delivered'}).expect(200)
  await request(app).post(path+'/payment').set('Authorization',driver).send({idempotencyKey:randomUUID(),method:'cash'}).expect(201)
  const history=await request(app).get(`/api/customer/orders?channel=delivery&cafe=${cafe}`).set('Authorization',token).expect(200)
  expect(history.body.fulfillment.status).toBe('delivered')
  expect(history.body.bill.status).toBe('paid')
  await request(app).get('/api/customer/receipt').set('Authorization',token).expect('Content-Type',/application\/pdf/).expect(200)
},25_000)

it('receives stock only once and writes off a selected batch to the movement ledger',async () => {
  const vendor=await request(app).post('/api/owner/suppliers').set('Authorization',owner).send({name:'Test supplier'}).expect(201)
  const material=await request(app).post('/api/owner/inventory').set('Authorization',owner).send({name:'Test flour',unit:'g',stock:0}).expect(201)
  const order=await request(app).post('/api/owner/purchase-orders').set('Authorization',owner)
    .send({supplierId:vendor.body.id,lines:[{ingredientId:material.body.id,quantity:1,inputUnit:'kg',unitCost:20}]}).expect(201)
  const path=`/api/owner/purchase-orders/${order.body.id}`
  const detail=await request(app).get(path).set('Authorization',owner).expect(200)
  expect(Number(detail.body.lines[0].quantity)).toBe(1000)
  await request(app).patch(path).set('Authorization',owner).send({status:'ordered'}).expect(200)
  const receipt={idempotencyKey:randomUUID(),lines:[{lineId:detail.body.lines[0].id,quantity:500,lot:'TEST-01'}]}
  for (const _attempt of [1,2]) expect((await request(app).post(path+'/receive').set('Authorization',owner).send(receipt).expect(201)).body.status).toBe('partial')
  const batches=await request(app).get('/api/owner/stock-batches?search=TEST-01').set('Authorization',owner).expect(200)
  expect(batches.body).toHaveLength(1)
  await request(app).post('/api/owner/stock-movements').set('Authorization',owner)
    .send({ingredientId:material.body.id,batchId:batches.body[0].id,quantity:50,reason:'damaged',memo:'Torn bag'}).expect(201)
  const updated=await request(app).get('/api/owner/stock-batches?search=TEST-01').set('Authorization',owner).expect(200)
  expect(Number(updated.body[0].remaining)).toBe(450)
  const forecast=await request(app).get('/api/owner/inventory-forecast').set('Authorization',owner).expect(200)
  const row=forecast.body.find((entry:{id:string})=>entry.id===material.body.id)
  expect(Number(row.stock)).toBe(450)
  expect(row.weekly).toBeNull()
},20_000)

it('imports each sandbox partner order into the common kitchen exactly once',async () => {
  const products=[{itemId:item.id,quantity:1}]
  for (const [channel,body] of [
    ['zomato',{restaurantOrder:'sandbox-42',products}],['swiggy',{ticket:'sandbox-42',entries:products}],
  ] as const) {
    const path=`/api/owner/integrations/${channel}/sandbox-orders`
    const first=await request(app).post(path).set('Authorization',owner).send(body).expect(201)
    const retry=await request(app).post(path).set('Authorization',owner).send(body).expect(201)
    expect(retry.body.id).toBe(first.body.id)
    expect(retry.body.source).toBe(channel)
  }
})

it('verifies Cashfree link payments and the webhook signature using the provider contract',async () => {
  vi.stubEnv('CASHFREE_APP_ID','test-id')
  vi.stubEnv('CASHFREE_SECRET_KEY','test-secret')
  const link={link_id:'example',link_url:'https://payments.cashfree.com/links/example',link_amount:100.25,link_amount_paid:100.25,link_currency:'INR',link_status:'PAID'}
  const provider=configuredPaymentProvider('cashfree',vi.fn<typeof fetch>(async (input) => {
    const suffix=new URL(String(input)).pathname
    if (suffix==='/pg/links/example') return Response.json(link)
    if (suffix==='/pg/links/example/orders') return Response.json([{order_id:'order_1',order_status:'PAID'}])
    if (suffix==='/pg/orders/order_1/payments') return Response.json([{payment_status:'SUCCESS',cf_payment_id:'1234567',payment_amount:100.25,payment_currency:'INR'}])
    return new Response(null,{status:404})
  }))!
  expect(await provider.status({id:'example',providerId:'example',amount:10025,currency:'INR'})).toMatchObject({status:'paid',paymentId:'1234567',orderId:'order_1'})
  const body=Buffer.from('{"data":{}}')
  const timestamp=String(Date.now())
  const signature=createHmac('sha256','test-secret').update(timestamp).update(body).digest('base64')
  expect(verifiedPaymentSignature('cashfree',body,signature,timestamp)).toBe(true)
  expect(verifiedPaymentSignature('cashfree',Buffer.from('{}'),signature,timestamp)).toBe(false)
})

it('includes manual cash income and saves one closing snapshot for the cafe day',async () => {
  const path='/api/owner/cash-register'
  const original=await request(app).get(path).set('Authorization',owner).expect(200)
  const today=original.body.today
  await request(app).post('/api/owner/income').set('Authorization',owner)
    .send({category:'Tasting booking',description:'Test cash receipt',method:'cash',amount:3000,earnedAt:today}).expect(201)
  const latest=await request(app).get(path).set('Authorization',owner).expect(200)
  const { totals }=latest.body
  expect(totals.otherCashIncome-original.body.totals.otherCashIncome).toBe(3000)
  const expected=1000+totals.receivedCash+totals.otherCashIncome-totals.refundedCash-230
  const close={serviceDate:today,openingFloat:1000,cashPaidOut:230,countedCash:expected+12}
  const saved=await request(app).post(path+'/close').set('Authorization',owner).send(close).expect(201)
  expect(saved.body.expectedCash).toBe(expected)
  expect(saved.body.difference).toBe(12)
  await request(app).post(path+'/close').set('Authorization',owner).send(close).expect(409)
  await request(app).get(path).set('Authorization',kitchen).expect(403)
})
