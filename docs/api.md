# HTTP API

All routes below start with `/api`. Prompts and errors are returned as JSON. Errors expose `error.code` and `error.message`. Staff and verified guests send their own opaque token as `Authorization: Bearer <token>`. Monetary values are integer currency minor units.

| Area | Routes |
|---|---|
| Service | `GET /health` |
| Staff identity | `POST /auth/login`, `GET /auth/session`, `POST /auth/logout` |
| Menu and table validation | `GET /public/menu?cafe=<slug>` or `?qr=<token>`, `GET /public/table/validate?qr=<token>` |
| Guest verification | `POST /auth/otp/request`, `POST /auth/otp/verify` |
| Guest service | `GET /customer/orders?qr=<token>`, `POST /customer/orders`, `POST /customer/requests`, `POST /customer/bill`, `POST /customer/feedback`, `GET /customer/receipt?qr=<token>` |
| Guest profile | `GET/PATCH /customer/profile`, `GET /customer/loyalty`, `GET /customer/rewards` |
| Staff floor | `GET/POST /owner/tables`, `PATCH/DELETE /owner/tables/:id`, `POST /owner/tables/:id/{seat,close,clean,rotate-qr}`, `GET /owner/tables/:id/qr` |
| Orders and billing | `GET/POST /owner/orders`, `PATCH /owner/orders/:id`, `GET /owner/sessions/:id/bill`, `POST /owner/sessions/:id/payment`, `GET /owner/payments` |
| Online checkout | `GET/POST /customer/checkout`, `POST /customer/checkout/:id/reconcile`, `POST /webhooks/payments/{razorpay,cashfree}`, `GET /owner/sessions/:id/checkout`, `POST /owner/sessions/:id/checkout/reconcile` |
| Refunds | `GET/POST /owner/payments/:id/refunds`, `POST /owner/payments/:id/refunds/:refundId/reconcile` |
| Cash and other income | `GET /owner/cash-register`, `POST /owner/cash-register/close`, `GET/POST /owner/income`, `PATCH/DELETE /owner/income/:id` |
| Pickup and delivery | `GET /public/delivery-quote?cafe=<slug>&postalCode=<postal-code>`, `GET /owner/fulfillment`, `PATCH /owner/fulfillment/:id`, `POST /owner/fulfillment/:id/payment`, `POST /owner/fulfillment/orders`, `GET/POST /owner/delivery-zones`, `PATCH /owner/delivery-zones/:id` |
| Purchasing | `GET/POST /owner/suppliers`, `GET/POST /owner/purchase-orders`, `GET/PATCH /owner/purchase-orders/:id`, `POST /owner/purchase-orders/:id/receive` |
| Inventory controls | `GET /owner/stock-batches`, `GET/POST /owner/stock-movements`, `GET /owner/inventory-forecast` |
| Partner development | `GET /owner/integrations`, `POST /owner/integrations/{zomato,swiggy}/sandbox-orders` in the local demo |
| Kitchen | `GET /kitchen/orders`, `PATCH /kitchen/orders/:id` |
| Management | `/owner/{menu,categories,request-types,inventory,recipes,expenses,reservations,waitlist,rewards,campaigns}` collections |
| Menu photos | `POST /owner/menu-image` with a JPG, PNG, or WebP request body, `GET /public/menu-photo/:cafe/:photo` for photos linked to the published menu |
| Overview and CRM | `GET /owner/{dashboard,reports,customers,customers/:id}`, `GET/PATCH /owner/settings`, `GET/POST /owner/staff`, `PATCH /owner/staff/:id` |
| Scheduled work | `POST /internal/reactivation` with the dedicated cron bearer token |

Place a guest order with `qr`, an `idempotencyKey`, and an `items` array containing `itemId`, `quantity`, and any `variantId`, `addonIds`, or `notes`. Reuse the same key and order details when retrying after an unknown result. Record a counter payment with an `idempotencyKey`, `method`, and optional `amount`. Check the bill endpoint for the current balance.

Kitchen progression is new → accepted → preparing → ready → served. Counter settlement moves fulfilled orders to completed. Socket.IO connections authenticate with the staff or guest token and receive `change` notifications. Re-fetch the authorized view on notification and reconnection.

Pickup and delivery use `channel` and café slug `cafe` in place of `qr` during verification, ordering, and hosted checkout. Delivery orders include `fulfillment.address` and `fulfillment.postalCode`; pickup supports optional `fulfillment.pickupAt` as an ISO date and time. Use the fulfillment route to complete pickup or delivery after the kitchen marks the ticket ready.

Hosted checkout uses the current outstanding bill. While the checkout is open, server-side settlement blocks counter collection. The reconciliation endpoint uses the provider’s payment record and verifies the reference, currency, and amount before posting payment. A refund reserves its requested amount while the provider is processing it. Reuse the same refund or stock receipt idempotency key when retrying an interrupted request.
