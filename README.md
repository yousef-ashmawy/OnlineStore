# Zanqela

Zanqela contains a bilingual web storefront, an Expo Android/iOS app, Site Admin, Seller Admin and a PostgreSQL order API. Web and Android have been exercised through checkout and mixed-seller fulfillment with simulated providers. The iOS bundle has been built locally. Launch still requires hosting, provider-account testing, app signing and iOS device testing. Demo data and prices are illustrative.

## Local PostgreSQL development

Install Node 22.13 or later and dependencies with `npm install`. Supply a PostgreSQL connection string in `DATABASE_URL`, run `npm run migrate --workspace @noor/api`, set `NOOR_POSTGRES_PREVIEW=true` and start `npm run api`. The API defaults to port 4000. Start `npm run web` separately; its Vite proxy expects port 4000. To use a different local API, set `ZANQELA_API_PROXY` before starting Vite, for example `http://127.0.0.1:4196`. An empty database has no catalog or administrator. Create an administrator with the bootstrap script and add real or explicitly marked test products in the admin page.

Alternatively, `compose.postgres-preview.yml` is a localhost-only development setup. Set `ZANQELA_PREVIEW_DB_PASSWORD` in your environment and run `docker compose -f compose.postgres-preview.yml up --build`. The local database volume is persistent; removing it deletes its data. This setup is not for live customers and has not been container-tested in this workspace. To create the first administrator, set `NOOR_ADMIN_EMAIL` and `NOOR_ADMIN_PASSWORD` securely in your shell, then run `docker compose -f compose.postgres-preview.yml run --rm --no-deps -e NOOR_ADMIN_EMAIL -e NOOR_ADMIN_PASSWORD --entrypoint node store scripts/bootstrap-postgres-admin.js`. The command refuses to replace an existing administrator or promote an existing account.

## This computer's visible demo

The visible test store uses a separate local PostgreSQL database under `apps/api/data/visible-demo/`. Its original SQLite data was copied into PostgreSQL and retained as `sqlite-before-postgres.sqlite` in that directory. To restart the demo after a reboot, run `powershell -File apps/api/scripts/start-visible-demo.ps1` from the repository root. It requires PostgreSQL 18, Node 22 and the existing demo database; it will not create or overwrite a database. PostgreSQL is bound to localhost with local trust authentication for this demo only.

Open the store at http://127.0.0.1:5189/ and its local test inbox at http://127.0.0.1:4197/. Demo verification, password-reset and order messages are captured locally. Use test details. The demo supports cash on delivery and local online payment simulation with approve and decline actions. Automated tests use mock payment and delivery providers in a separate database. The Android emulator test build routes to the same local backend and opens the simulator in its browser.

The demo launcher applies the current PostgreSQL migrations and adds 60 bilingual sample listings and illustrative photos to the existing demo catalog. The additions are available on web and Android. The seed can run again without overwriting existing listings or stock and requires a loopback database identified as a demo. The launcher serves cached demo photos on port 4198 and maps the port into the emulator.

For a pending cash-on-delivery demo order without shipment details, a signed-in customer can choose **Simulate delivery (demo)** to exercise the delivered and return-request screens. After requesting a return on a simulated delivery, the customer can choose **Simulate return approval (demo)** to see the approval status. These actions record simulated status transitions and test notifications in the demo database; they do not dispatch a courier, arrange a pickup or issue a refund. The endpoints require an explicit demo flag, a non-production preview and localhost binding, and are unavailable in production.

## Existing SQLite data

The previous server is preserved as `apps/api/src/server-sqlite-legacy.js` for rollback and testing. The PostgreSQL API does not automatically read, modify, or delete old SQLite data. Before importing, stop all SQLite writers and make a verified backup. `apps/api/scripts/import-sqlite-to-postgres.js` copies a snapshot into an empty PostgreSQL schema when `NOOR_SQLITE_IMPORT_FILE` and `DATABASE_URL` are set. It refuses to overwrite an existing store. Test the migration, compare records, and rehearse backup and restore before any cutover.

## Mobile app

Run `npm run mobile` with Expo SDK 57 and an SDK 57-compatible Expo Go. Android emulators use `http://10.0.2.2:4000` by default; set `EXPO_PUBLIC_API_URL` before starting Expo for a different API. The website proxy and the mobile URL must target the same API instance to show the same products and prices. For example, if the website uses a demo API on port 4196, set the Android emulator URL to `http://10.0.2.2:4196`; a physical device needs an address it can reach on its own network. Arabic is a preview and merchant product information needs review. The Android customer journey and hosted-payment handoff have been tested with mocked providers; a real Paymob sandbox account is still needed to verify an actual payment.

## Saved items

Guest saved items stay on the browser or device where they were added. When a customer signs in, those items are merged into that account; signing into the same account on the website and mobile app then shares its saved list when both connect to the same API. Changes are not pushed instantly between devices: open Saved to refresh the list. Failed changes remain queued for their original account and can be retried after reconnecting; the app shows a retry option when synchronization fails. Products that are no longer available cannot be added to the account list.

## Marketplace administration

Site Admin at `/admin.html` manages seller approvals and suspensions, reviews seller fulfillment from Orders and checks provider configuration in Providers. The local demo uses `admin@zanqela.test`. Run `pwsh -File apps/api/scripts/setup-visible-demo-admin.ps1 -ShowPassword` from the repository root under the Windows account that created it to view the generated password locally. Use `scripts/bootstrap-postgres-admin.js` from the API workspace for production administrator setup.

At `/seller.html`, a seller signs in with an account that Site Admin has approved. Sellers manage their own listings, EGP prices, inventory and a flat delivery fee in whole EGP. The platform default applies when the seller leaves their rate unset. Checkout charges each seller once and charges platform delivery once if the bag also contains Zanqela items. New quotes use the latest rates. Existing orders retain the rate and item totals accepted at checkout.

The local demo enables simulated courier booking and payouts. After Site Admin confirms an eligible order, the seller can book a test shipment and record shipment and delivery for their own items. The customer sees the delivery breakdown and tracking in their web and mobile accounts. Site Admin can record one simulated payout per delivered seller shipment. Each test payout uses the seller's item subtotal and excludes delivery charges and fees. A return holds the payout. The visible demo uses a zero-day test hold so the flow can be exercised immediately. Courier dispatch, recipient handoff and real-money settlement require separate live-provider setup and operations.

The production Bosta and Paymob Send paths are disabled by default. See the [provider configuration and reconciliation instructions](docs/production-setup.md#marketplace-courier-and-seller-settlements) for the initial cash-on-delivery launch scope.

## Production preparation

`compose.production.yml` references a managed PostgreSQL `DATABASE_URL`, a versioned migration job, a containerized API and a Caddy HTTPS proxy. It has not been built or deployed here. Provide the database, domain, provider accounts, secrets, certificate handling, verified backups and monitoring before deployment. Apply the schema and bootstrap an administrator separately; see `docs/production-setup.md`. Keep Paymob test mode and Bosta disabled until provider testing and business operations are ready. Live Paymob is opt-in and requires matching production credentials and merchant-account validation.

The mobile production profile is in `apps/mobile/eas.json`. Set `EXPO_PUBLIC_API_URL` in the EAS production environment to the public HTTPS storefront origin without a trailing slash. The build rejects emulator and loopback addresses. Its proposed application identifier is `com.zanqela.store` for both stores. Confirm availability and sign each platform's build before registering or publishing it.

Prices are EGP with a configurable VAT-inclusive delivery fee. Validate tax classification, pricing, inventory and delivery with the business before launch. Password reset and verification require authenticated TLS SMTP. Order notifications are delivered at least once and can be duplicated if a process stops after SMTP acceptance.

On Android and iOS, staff can open the corresponding web portal from Account. Active sellers see Seller Admin, and site administrators see Site Admin. Sign in separately in the browser. The mobile app does not transfer its session to the portal.
