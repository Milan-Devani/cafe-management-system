# Implementation plan

## Architecture and delivery order

1. Establish the project, typed HTTP client, shared controls, theme, staff identity, tenant boundary, and database migrations.
2. Build the owner workspace around the daily service overview, floor, menu, inventory, customer, and finance tools.
3. Connect table QR browsing and checkout to server-side OTP and atomic order placement.
4. Connect kitchen, owner, and customer views to authorized live invalidation. Read persisted state again after reconnect.
5. Connect payment, visit completion, loyalty, recipe stock movements, feedback, and reporting to the same order lifecycle.
6. Add deployment setup, provider configuration, scheduled jobs, and backup documentation. Exercise the local system and record hosted checks that need credentials.

## Database

One café contains branches, settings, staff memberships, tables, and a menu. Each tenant-owned record has a café key and uses tenant-qualified foreign keys. QR tokens refer to tables. Staff open a table session before customers can order. Customers have one identity per café and normalized phone number. One visit per customer and dining session connects multiple orders. Order lines snapshot prices and options. Payments, loyalty awards, and stock consumption use database transactions and idempotency constraints. Store amount values in minor currency units. The local demo runs the PostgreSQL schema on a disk-backed embedded database. Hosted deployments use Supabase PostgreSQL and Supabase Auth.

## User flows

- Owner or staff signs in, seats a table, manages the menu and floor, handles requests, records a verified counter payment, closes the session, and confirms cleaning.
- Guest opens the table QR, browses before identification, chooses options, completes the OTP challenge at checkout, and tracks submitted tickets. The same guest session supports additional orders and table service requests.
- Kitchen staff sign in, accept and prepare tickets, and signal readiness. Service staff serve the order and complete requests.

## Component system

The frontend lives in `frontend/src`. The `app/` folder owns routing, the application shell, and global styles. Each portal loads its own feature.

- `features/customer/` contains the guest menu, cart, phone verification, and order tracking. `CustomerPage` loads the menu, and `CustomerMenu` coordinates guest actions with the cart and order components.
- `features/kitchen/` contains the board, ticket controls, and ticket dialogs. The board owns live updates and sends data and callbacks to its ticket components.
- `features/owner/` contains the workspace and separate modules for dining, catalog, inventory, finance, and other owner tools. Record editing is reused within the owner feature.
- `features/staff/` provides the sign-in gate shared by owner and kitchen screens.
- `shared/ui/` provides controls, overlays, and status feedback. `shared/api/` owns requests, sessions, and live connections. Shared code can be used by features without depending on any portal.

Shared Radix-based controls, theme variables, keyboard focus, status labels, search, tables, responsive dialogs, and action menus support all three portals. The owner view prioritizes one floor plan and the day's operating data. The kitchen view prioritizes readable tickets and one next action per ticket. The guest view centers product photography, menu categories, and cart access.

## Security boundaries

The API resolves café and role from authenticated context and scopes database operations accordingly. RLS and Storage policies apply to direct Supabase access. Validate all requests server-side, limit OTP and login attempts, expire challenges and customer sessions, and refuse development authentication in production. Socket messages invalidate authorized views. Payment confirmation and loyalty credits depend on trusted server-side records. Demo customers, credentials, and table tokens are local development fixtures.
