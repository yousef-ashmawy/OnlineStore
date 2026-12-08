# Production preparation and integration status

The normal API entry point is PostgreSQL-backed. `compose.production.yml` is a deployment draft using a managed PostgreSQL `DATABASE_URL`, a schema migration job, the application and a Caddy HTTPS proxy. It has not been built, deployed, or tested with a real provider account. Do not accept live orders yet.

## Database and initial administrator

Provision PostgreSQL with encrypted connections, backups, a restore procedure, monitoring and appropriate credentials. Store `DATABASE_URL` in the hosting secret store. The migration job runs `apps/api/scripts/migrate-postgres.js`, which applies the versioned schema in a transaction and refuses an existing unversioned store schema. The API verifies the migration checksum at production startup. Test database access and restore with the chosen host before launch.

For existing SQLite data, stop the old API and back up the database consistently. Run `apps/api/scripts/import-sqlite-to-postgres.js` with `NOOR_SQLITE_IMPORT_FILE` and `DATABASE_URL` pointing to a separate empty destination. It copies the snapshot transactionally and refuses to overwrite existing destination rows. Verify data, counts, financial records, authentication, backups and rollback before switching traffic. The old SQLite server remains in `apps/api/src/server-sqlite-legacy.js`; keep its database and backup until the cutover has been verified.

The API does not create an administrator automatically. Set `NOOR_ADMIN_EMAIL` and `NOOR_ADMIN_PASSWORD` securely and run `apps/api/scripts/bootstrap-postgres-admin.js` once against the migrated database. It refuses to replace an administrator or promote an existing customer. Add and review real inventory and Arabic product names before inviting customers.

## Providers and operations

Production seller courier booking and seller payouts have separate, disabled-by-default provider integrations. See the [marketplace activation and reconciliation steps](production-setup.md#marketplace-courier-and-seller-settlements). The local demo uses its independent simulation ledgers.

- Paymob Accept has explicit local simulation, provider test and production-only live settings. Signed callback, duplicate, decline and timeout behavior is tested with mocks. Merchant-account validation and real refunds remain launch dependencies.
- Bosta booking and reconciliation are mock-tested for confirmed Egypt cash-on-delivery orders. Account-based testing, shipment cancellation and authenticated delivery status updates remain unfinished. Keep it disabled until verified.
- Email uses authenticated TLS SMTP. PostgreSQL tests use a mock transport; SES requires a verified sending identity, region-specific SMTP credentials, production access and end-to-end testing. Notification delivery is at-least-once and can duplicate after a crash.
- The Compose file keeps the API off public host ports and trusts one reverse-proxy hop. Validate proxy behavior, rate limiting, network isolation, security, logging, monitoring and backup restoration on the chosen host. Do not place an additional untrusted proxy in front of the API without revisiting this configuration.
- Arabic remains a preview. Website and mobile device testing, including the mobile hosted-payment return flow, is still required. Product content must be supplied by the merchant.

No hosting, domain, Paymob, Bosta or SES accounts were supplied. Never commit real credentials to this repository. Review Egyptian tax rates, pricing and delivery terms with the business before launch.
