import { z } from 'zod'
import type { QueryRunner } from './data.js'
import { fail, one } from './http.js'

export const directChannel = z.enum(['takeaway','delivery'])
export type DirectChannel = z.infer<typeof directChannel>
export const slugInput = z.string().trim().min(1).max(100)
export const postalCodeInput = z.string().trim().toUpperCase().transform((value) => value.replace(/[\s-]/g,''))
  .pipe(z.string().regex(/^[A-Z0-9]{3,10}$/,'Enter a valid postal code.'))
export const fulfillmentInput = z.object({
  address: z.string().trim().min(8,'Enter the full delivery address.').max(350).optional(),
  postalCode: postalCodeInput.optional(),
  pickupAt: z.iso.datetime({ offset: true }).optional(),
})
export type FulfillmentInput = z.infer<typeof fulfillmentInput>

export function canUseChannel(settings: Record<string,unknown>, channel: DirectChannel) {
  return channel === 'delivery' ? settings.deliveryEnabled === true : settings.takeawayEnabled !== false
}

export async function matchZone(tx: QueryRunner, cafeId: string, postalCode: string) {
  return one<{ id: string; name: string; fee: number; minimum_order: number }>(tx, `select id,name,fee,minimum_order
    from delivery_zones where cafe_id=$1 and active and starts_with($2,postal_prefix)
    order by length(postal_prefix) desc limit 1`, [cafeId, postalCode])
}

export async function prepareFulfillment(tx: QueryRunner, cafeId: string, sessionId: string, channel: string, input: FulfillmentInput | undefined, subtotal: number) {
  if (channel === 'dine_in') return 0
  if (channel === 'delivery') {
    if (!input?.address || !input.postalCode) fail(400,'ADDRESS_REQUIRED','A delivery address and postal code are required.')
    const zone = await matchZone(tx,cafeId,input.postalCode)
    if (!zone) fail(422,'ZONE_UNAVAILABLE','This address is outside the delivery area.')
    if (subtotal < zone.minimum_order) fail(422,'DELIVERY_MINIMUM','The food subtotal is below the delivery minimum for this area.')
    await tx.query(`insert into fulfillments(cafe_id,table_session_id,channel,delivery_zone_id,customer_address,postal_code)
      values($1,$2,$3,$4,$5,$6)`, [cafeId,sessionId,channel,zone.id,input.address,input.postalCode])
    return zone.fee
  }
  const pickup = input?.pickupAt ? new Date(input.pickupAt) : null
  if (pickup && (pickup.getTime() < Date.now()+10*60_000 || pickup.getTime() > Date.now()+7*86_400_000)) {
    fail(422,'PICKUP_TIME_UNAVAILABLE','Choose a pickup time between 10 minutes and 7 days from now.')
  }
  await tx.query('insert into fulfillments(cafe_id,table_session_id,channel,pickup_at) values($1,$2,$3,$4)',[cafeId,sessionId,channel,pickup])
  return 0
}
