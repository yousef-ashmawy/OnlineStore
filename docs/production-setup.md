# Production preparation and integration status

The normal API entry point is PostgreSQL-backed. `compose.production.yml` is a deployment draft using a managed PostgreSQL `DATABASE_URL`, a schema migration job, the application and a Caddy HTTPS proxy. It has not been built, deployed, or tested with a real provider account. Do not accept live orders yet.

## Database and initial administrator

Provision PostgreSQL with encrypted connections, backups, a restore procedure, monitoring and appropriate credentials. Store `DATABASE_URL` in the hosting secret store. The migration job runs `apps/api/scripts/migrate-postgres.js`, which applies the versioned schema in a transaction and refuses an existing unversioned store schema. The API verifies the migration checksum at production startup. Test database access and restore with the chosen host before launch.

For existing SQLite data, stop the old API and back up the database consistently. Run `apps/api/scripts/import-sqlite-to-postgres.js` with `NOOR_SQLITE_IMPORT_FILE` and `DATABASE_URL` pointing to a separate empty destination. It copies the snapshot transactionally and refuses to overwrite existing destination rows. Verify data, counts, financial records, authentication, backups and rollback before switching traffic. The old SQLite server remains in `apps/api/src/server-sqlite-legacy.js`; keep its database and backup until the cutover has been verified.

The API does not create an administrator automatically. Set `NOOR_ADMIN_EMAIL` and `NOOR_ADMIN_PASSWORD` securely and run `apps/api/scripts/bootstrap-postgres-admin.js` once against the migrated database. It refuses to replace an administrator or promote an existing customer. Add and review real inventory and Arabic product names before inviting customers.

## Providers and operations

- Paymob Accept supports a local simulation, provider test credentials and a production-only live mode. Signed callbacks determine paid status. Provider-account validation, reconciliation operations and real refunds require merchant setup.
- Bosta booking, reconciliation and authenticated tracking use mock-tested provider paths. Validate the business account and its tracking credentials before activation. Carrier cancellation still requires a provider workflow.
- Email uses authenticated TLS SMTP. PostgreSQL tests use a mock transport; SES requires a verified sending identity, region-specific SMTP credentials, production access and end-to-end testing. Notification delivery is at-least-once and can duplicate after a crash.
- The Compose file keeps the API off public host ports and trusts one reverse-proxy hop. Validate proxy behavior, rate limiting, network isolation, security, logging, monitoring and backup restoration on the chosen host. Do not place an additional untrusted proxy in front of the API without revisiting this configuration.
- Arabic remains a preview. Website and mobile device testing, including the mobile hosted-payment return flow, is still required. Product content must be supplied by the merchant.

No hosting, domain, Paymob, Bosta or SES accounts were supplied. Never commit real credentials to this repository. Review Egyptian tax rates, pricing and delivery terms with the business before launch.

## Marketplace courier and seller settlements

The local demo stays in simulation mode. Its booking and payout records are separate from live records, and its orders are ineligible for live operations. Production Compose defaults both marketplace integrations to `disabled`. Migrations `007` and `008` add the two ledgers. The production API applies live workflow eligibility only to orders placed on the production checkout after these migrations.

### Bosta seller courier

1. Validate your Bosta business account, production API key, seller pickup locations and COD remittance to the platform with Bosta. Configure `NOOR_BOSTA_API_KEY` through the deployment’s secret store.
2. In Site Admin under Sellers, record each approved seller’s pickup location ID after checking it against Bosta. A live booking uses that location for handoff. The seller supplies the matching city and district in Seller Admin.
3. Keep `NOOR_BOSTA_SELLER_MODE=disabled` until validation. When approved, set `NOOR_BOSTA_ENABLED=true`, `NOOR_BOSTA_SELLER_MODE=live` and `NOOR_BOSTA_SELLER_COD_POLICY=platform_collects_per_shipment`. Site Admin reviews the checkout's fixed allocation before a live booking. Each seller and the platform collect their own merchandise and delivery share. The shares together equal the captured total. Enable `NOOR_BOSTA_SELLER_PREPAID_ENABLED=true` only after verifying that Bosta will book approved live Paymob orders with zero COD. Local and provider test payments are ineligible for real bookings.
4. For a booking requiring review, find the order reference in Bosta first. In Site Admin, record the verified booking and tracking number or confirm the absence of a booking before another attempt.
5. To enable automatic tracking after merchant-account testing, set `NOOR_BOSTA_TRACKING_MODE=live` and supply a read-only `NOOR_BOSTA_TRACKING_API_KEY`. The worker matches each booked domestic delivery by tracking number and business reference. It checks active shipments about every five minutes within a shared limit of four inquiries per minute, with longer delays for failures and exceptions. Site Admin can request an eligible inquiry or record a verified manual update. Tracking starts with explicitly recorded production orders. [Bosta authenticated API reference](https://docs.bosta.co/api/) · [Bosta delivery status codes](https://docs.bosta.co/docs/how-to/get-delivery-status-via-webhook/)
6. Verified pickup and in-transit states advance a shipment to shipped. Bosta delivery confirmation advances it to delivered. For a reviewed marketplace order, the overall order advances automatically when every expected shipment reaches the relevant milestone through verified Bosta tracking. Orders with a manual shipment or missing tracking evidence remain available for Site Admin to complete after verifying every shipment.

[Bosta delivery API documentation](https://docs.bosta.co/docs/how-to/create-your-first-delivery/)

### Paymob Accept checkout

The local demo uses a loopback-only simulation page with explicit approve and decline actions. It asks for no card details and uses independent simulated transaction records. For merchant testing, configure `NOOR_PAYMOB_MODE=test`, a matching test integration ID, its public and secret keys, and the callback HMAC secret. Use the merchant's verified HTTPS storefront origin for callbacks. The provider accepts only payments from the configured integration. Test orders and attempts retain their mode when settings change.

After merchant approval and account-based testing, enable `NOOR_PAYMOB_MODE=live` only on the production HTTPS deployment with the matching live keys and integration ID. Complete or reconcile pending test sessions before changing modes. Paymob's processed callback confirms the payment and binds its ID, EGP amount and integration to Zanqela's stored attempt. A decline can reopen the same unexpired hosted session. An uncertain or expired attempt remains available for operations review. Returning to the storefront or mobile app only refreshes status.

[Paymob Intention API](https://developers.paymob.com/paymob-docs/developers/intention-apis/create-intention) · [Callback verification](https://developers.paymob.com/paymob-docs/developers/webhook-callbacks-and-hmac/hmac)

### Paymob Send seller payouts

1. Obtain Paymob Send access separately from the Paymob checkout account. Validate the Paymob Send API and Egyptian bank-wallet channel with its provisioned account and budget before enabling the Zanqela live action. The configured API host is `https://payouts.paymobsolutions.com`.
2. Inject `NOOR_PAYMOB_PAYOUT_CLIENT_ID`, `NOOR_PAYMOB_PAYOUT_CLIENT_SECRET`, `NOOR_PAYMOB_PAYOUT_USERNAME`, `NOOR_PAYMOB_PAYOUT_PASSWORD` and `NOOR_PAYMOB_PAYOUT_WALLETS` through the secret store. The last is a JSON object keyed by seller account ID. Each value has the recipient's verified `name` and Egyptian wallet `phone` in local 11-digit format. Keep wallet data in the secret store. Sellers and administrators see settlement status without the wallet data.
3. Keep `NOOR_SELLER_PAYOUT_MODE=disabled` until launch validation. Set the approved delivery hold with `NOOR_SELLER_PAYOUT_HOLD_DAYS` (defaults to 30 days), and use `NOOR_SELLER_PAYOUT_MODE=live` only after approval. Reconciliation remains available with credentials configured when new transfers are disabled.
4. In Site Admin under Seller settlements, prepare an eligible, delivered production COD fulfillment using the internal reconciliation reference for collected funds and the approved EGP amount. Review the amount after any business deductions. The server caps it at the captured seller merchandise subtotal and the wallet limit. Delivery charges are outside this ceiling. A separate confirmation sends the prepared transfer once.
5. Use **Reconcile with Paymob** to look up pending or uncertain transfers by their stored payout ID. An absent provider result stays under review. A return holds an unsent record and flags an in-flight or completed transfer for finance review. Reversal and repayment remain finance operations.

[Paymob Send onboarding](https://developers.paymob.com/paymob-docs/beyond-payments/payouts) · [Bank wallet API](https://developers.paymob.com/paymob-docs/developers/payouts-apis/cashin-api/bank-wallet) · [Inquiry API](https://developers.paymob.com/paymob-docs/developers/payouts-apis/inquires/bulk-transaction-inquiry-by-reference)
