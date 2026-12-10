# Service Café Workspace

Three connected portals for a single café, with a tenant-scoped PostgreSQL schema. Ember & Oak is the seeded development café.

## Project folders

| Folder | Contents | Deployment root |
| --- | --- | --- |
| [frontend/](frontend/) | Vite app, React screens, public assets, and frontend environment template | `frontend` on Vercel |
| [server/](server/) | Express API, Supabase migrations, backend tests, and backend environment template | `server` on Render |

Each folder has its own `package.json` and `package-lock.json`. The repository root provides commands for running both apps together and running browser tests.

## Run locally

Use Node.js 22.12 or newer.

```sh
npm ci
npm run setup
npm run dev
```

Open [Owner workspace](http://localhost:5173/owner), [Kitchen display](http://localhost:5173/kitchen), [Table 05 guest menu](http://localhost:5173/menu/demo-ember-oak-t05), or [Pickup menu](http://localhost:5173/menu?cafe=ember-oak&channel=takeaway). The owner workspace opens a demo session on localhost. The kitchen sign-in screen offers a demo account. During guest checkout, use a valid-format sample phone number and the local verification code `0000`.

The [printable demo QR sheet](docs/demo-qr.html) targets localhost. For a demo on your local network, set `FRONTEND_URL` to the phone-accessible origin before starting the API. Run `node scripts/demo-qr.mjs <frontend-origin>` and print the regenerated sheet.

The API listens on port 5000. Local records persist in `server/.local-data/postgres` across restarts. If a database already exists at the former repository-root path `.local-data/postgres`, the API uses it by default. The development database automatically applies migrations and seeds one café on its first run. Set a separate `DEMO_DATABASE_PATH` in `server/.env` for a fresh demo. `CAFE_DEMO_SEED=false` disables fixtures for a fresh database.

For separate local terminals, run `npm run dev` from each app folder after installing its dependencies with `npm ci`. Put API overrides in `server/.env` and frontend overrides in `frontend/.env`. The frontend proxies requests to the local API when `VITE_API_ORIGIN` is empty.

## Run checks

```sh
npm run build
npm test
npx playwright install chromium
npm run test:e2e
```

The browser suite starts isolated servers and a disposable PostgreSQL database. The development-only shared component preview is at [Components](http://localhost:5173/components).

## Release coverage

The local build covers dine-in, pickup and direct delivery, OTP, live kitchen tickets, driver assignments, cash-on-delivery collection, counter settlement, PDF receipts, customer profiles, loyalty, and persisted service notifications. Owners can configure postal-code delivery zones, record refunds and other income, close the cash drawer, manage suppliers and purchasing, receive stock by batch, audit wastage and supplier returns, and review stock forecasts and financial reports.

Razorpay and Cashfree hosted payment links, reconciliation, and refunds run against simulated provider responses in automated tests. Merchant credentials are required for provider sandbox and live acceptance tests. Zomato and Swiggy sandbox orders run locally under **Integrations** and reach the common kitchen. Live partner synchronization requires approved provider access, outlet mapping, and contract verification.

Production deployment and live verification of Supabase Auth, private Storage, WhatsApp Cloud API, Redis, and payment providers are separate release tasks. The operational workflows here cover the implemented scope. Broader requirements such as full translations, custom permission policies, payroll and attendance, and complete platform settlement reporting remain open.

## Project documentation

- [Architecture and user flows](docs/architecture.md)
- [HTTP API](docs/api.md)
- [Deployment, scheduling, and recovery](docs/deployment.md)

Menu demo photography in `frontend/public/menu/` was generated with ImageGen. The hero prompt specified a walnut café table, latte art, croissant, and morning side light. The thumbnail prompt requested a matching 3-by-3 contact sheet of the nine seeded menu products. Replace the images through menu settings when configuring a live café.
