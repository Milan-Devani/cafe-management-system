# Deployment and recovery

## Deploy one café

1. Create a Supabase project. Run the Supabase CLI from `server/`. From there, initialize the CLI configuration if needed, link the project, and run `supabase db push` to apply `server/supabase/migrations/`. Leave `server/supabase/demo.sql` for local fixtures. Enable production Phone Auth and an authorized SMS provider.
2. Create the initial owner in Supabase Auth. In the SQL editor create one row in `cafes`, one row in `branches` with that café ID, and a `cafe_memberships` row with the café ID, the owner's Auth user ID, email, name, and role `owner`. Start with the business's actual currency and timezone.
3. Provision `render.yaml` from the repository and configure its private environment variables. For an existing or manually created Render service, set **Root Directory** to `server`, **Build Command** to `npm ci --omit=dev`, **Start Command** to `npm start`, and **Health Check Path** to `/api/health`. The persistent API can use the Supabase session pooler with a verified TLS connection. Use the Supabase direct connection when IPv6 is available. Configure the exact HTTPS frontend origin in `FRONTEND_URL`. Set the service-role key for server-side staff invitations and outbox subscriptions. Keep provider keys and the database URL on the API.
4. Import the repository into Vercel, set **Root Directory** to `frontend`, and set `VITE_API_ORIGIN` to the deployed HTTPS Render API origin. The Vite build contains only public configuration.
   Set the same origin in Render as `PUBLIC_API_ORIGIN` to enable hosted menu photo uploads to the private Supabase bucket.
5. Verify the database-backed health route, customer verification, notification permissions, refunds policy, and your print layout before using the service with guests. Set up alerts for repeated server errors, cold starts, and scheduled job failures.

Render Free can spin down and has an ephemeral filesystem. Supabase stores operational records. [Render Free service limits](https://render.com/docs/free) and [Supabase database connection modes](https://supabase.com/docs/guides/database/connecting-to-postgres).

For an existing deployment, apply `server/supabase/migrations/202612100012_staff_alerts.sql` before deploying the staff-alert backend. Use the normal migration process; do not rerun the fresh-project SQL setup against an existing database. Both the owner workspace and kitchen show pending service and bill requests. Approving acknowledges a request; declining records the decision and allows a new bill request. Neither action records payment. To hear announcements, staff must enable voice or sound on each screen after opening it; browser and device audio settings still apply.

## Online payments and fulfillment

Set `PAYMENT_CAFE_SLUG` to the café that owns the merchant account. Keep provider credentials on the API and select the provider in **Settings → Online checkout**. Start with test credentials and review payment links, cancellation, webhook delivery, recovery, and refunds before enabling live charges.

- Razorpay reads `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, and `RAZORPAY_WEBHOOK_SECRET`. Configure the payment-link webhook at `/api/webhooks/payments/razorpay`. [Razorpay payment links](https://razorpay.com/docs/api/payments/payment-links/create-standard), [refund APIs](https://razorpay.com/docs/api/refunds/).
- Cashfree reads `CASHFREE_APP_ID`, `CASHFREE_SECRET_KEY`, and `CASHFREE_MODE`. The default is sandbox. Configure payment-link status webhooks at `/api/webhooks/payments/cashfree` and verify them from the merchant console. [Cashfree payment links](https://www.cashfree.com/docs/api-reference/payments/latest/payment-links/create-payment-link), [webhook verification](https://www.cashfree.com/devstudio/preview/pg/tools/webhookVerification).

When a provider response is uncertain, open the table bill and use **Check payment** or **Cancel online checkout** before taking a second payment. For a pending refund, use **Check status** from **Payments & refunds**. The refund ledger preserves the original receipt and reports refund amounts separately.

Enable **Accept delivery orders** in Settings and create the postal-code prefixes, fees, and minimum orders in **Pickup & delivery → Delivery zones**. Assign active delivery staff to the relevant orders. Staff can record collected funds after handoff. For live partners, obtain approved access and confirm menu identifiers, event signing, and settlement fields against the provider contract. The local app has separate sandbox order adapters for both channels. [Zomato POS integration overview](https://www.zomato.com/developer/integration/docs/overview/).

## Schedule health checks and reactivation

For an external health check, add the GitHub Actions repository secret `BACKEND_API_URL` with the Render API origin (for example, `https://your-service.onrender.com`, without `/api/health`). Push `.github/workflows/keep-alive.yml` to the default branch, then run **Backend health check** from the Actions tab to verify it. The workflow also runs every ten minutes; `/api/health` queries the configured database. Resume a paused Supabase project from its dashboard first. GitHub schedules can be delayed or disabled, and Supabase does not guarantee that automated checks prevent inactivity pauses. Continuous operation also consumes Render free instance hours.

For reactivation, create the Vault entries noted in `server/supabase/schedule.example.sql`, enable Cron and pg_net, then run the reactivation statement in the Supabase SQL editor. The example also contains an optional health job; omit it if using the external workflow above. The reactivation pass selects consenting customers using each active campaign’s inactivity setting and creates at most one recipient per campaign and completed-visit cycle. It rechecks eligibility immediately before sending. Use an approved WhatsApp template that takes no variables and configure the authorized Meta number, token, and Graph version on Render. Provider rate limits are retried. Ambiguous delivery outcomes are recorded for manual reconciliation.

Check Cron history and pg_net responses after activation. [Supabase Cron quickstart](https://supabase.com/docs/guides/cron/quickstart) and [Meta Cloud API template request](https://www.postman.com/meta/whatsapp-business-platform/request/o65u5m5/send-message-template-text).

## Optional linked WhatsApp device

The linked-device provider is opt-in and independent of the existing Supabase OTP and Meta Cloud API provider. Baileys is unofficial; connection or delivery can fail or the WhatsApp account may be restricted. Do not enable it for customer verification until a test number has successfully paired and delivered a test OTP. Do not deploy the linked device on Render Free for reliable operation: it sleeps and does not retain its local filesystem. Use one continuously running instance with an absolute `WHATSAPP_SESSION_DIR` on a persistent private disk. Protect and back up that directory as account credentials; do not share it between running instances or commit it to Git. QR codes grant device access and are visible only to signed-in owners.

1. Apply migration `202612100011_whatsapp.sql` using the existing Supabase migration process. Do not re-run the entire setup or seed against an existing cafe.
2. Set `WHATSAPP_SESSION_DIR` to the persistent disk directory and deploy the backend. In the owner workspace open **Settings → WhatsApp → Connect WhatsApp** and scan the QR from WhatsApp's linked devices screen. Verify it reconnects after a restart.
3. To use WhatsApp for guest codes, generate a unique random secret of at least 32 characters, set it as `WHATSAPP_OTP_SECRET`, and set `OTP_PROVIDER=baileys`. Keep the secret private and stable across restarts. Codes expire in five minutes and cannot be reused. Switching back to `OTP_PROVIDER=supabase` restores the original provider.
4. To send text receipts with the item names, paid total and current points, set `WHATSAPP_RECEIPTS_SINCE` to an explicit UTC ISO timestamp, then set `WHATSAPP_RECEIPTS_ENABLED=true`. Only fully paid visits after that timestamp are queued. A disconnected device leaves receipts pending; a send with an unknown outcome is marked failed for review instead of automatically retrying. Receipts are not PDF attachments and the provider acknowledgement is not proof of delivery.
5. For linked-device reactivation, set `VITE_WHATSAPP_LINKED_ENABLED=true` on the frontend, deploy it, and enter **Linked WhatsApp message** on each campaign. Then set `WHATSAPP_CAMPAIGN_PROVIDER=baileys` on the backend. The existing scheduled reactivation job must still be configured; it rechecks consent and campaign eligibility before sending. Unset the variable to restore Meta Cloud API delivery. Only opted-in customers with eligible active campaigns are contacted.

Keep the new provider disabled until the migration, persistent storage, live pairing and test deliveries have been verified. Do not send a real customer's OTP or promotional messages as a deployment test.

Set `REDIS_URL` to enable the BullMQ worker for reactivation passes. With no Redis configured, the authenticated schedule runs the same bounded pass directly against the PostgreSQL recipient queue.

## Back up and restore

Schedule an encrypted remote backup using an environment with the Supabase CLI and Docker. Store the database connection in its secret store and interpolate it only into the CLI call. Capture schema, data, and roles separately with `supabase db dump` using `--data-only --use-copy` and `--role-only` for their respective dumps. Export Storage bucket objects separately to encrypted storage. Restrict backups to approved operations staff and apply your retention policy.

The included PowerShell runner takes the connection from `CAFE_BACKUP_DATABASE_URL`. From the repository root, point the scheduler at `pwsh -File server/scripts/backup.ps1 -Destination <encrypted-backup-volume>`. A backup folder has a `COMPLETE` marker after all three dumps succeed.

Restore into a disposable Supabase project using the [Supabase restore procedure](https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore). Verify owner membership, an order-to-invoice read, and object access before switching traffic. [Supabase backup guidance](https://supabase.com/docs/guides/platform/backups).
