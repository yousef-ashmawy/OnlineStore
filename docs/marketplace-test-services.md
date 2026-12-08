# Marketplace test services

These are local simulations. No courier is contacted and no money is transferred. They are unavailable in production and when the preview binds to a network interface. Apply the reviewed PostgreSQL migrations through version 006 before starting the API.

For a local, non-production PostgreSQL preview bound to `127.0.0.1`, set `NOOR_POSTGRES_PREVIEW=true` and `NOOR_HOST=127.0.0.1`. Set `NOOR_TEST_COURIER_ENABLED=true` to enable test courier bookings and `NOOR_TEST_PAYOUTS_ENABLED=true` to enable the test payout ledger. Requests must also originate from a loopback connection. Restart the API after changing these settings.

The seller can create a simulated tracking number for their own confirmed, eligible fulfillment. Booking alone does not mark the shipment dispatched. The seller may separately record shipped and delivered states; those updates do not book a real pickup or contact a carrier. The seller portal does not expose recipient details, so actual delivery would require a separately designed workflow.

The site administrator can record one simulated ledger entry per eligible fulfillment. The seller's own captured item prices and quantities are included, in EGP; delivery charges, fees, commissions and transfers are excluded. Both the seller fulfillment and the overall order must be delivered, an online payment must be confirmed or the order must use cash on delivery, and the order must have no return request. By default, the overall delivery event must be at least 30 days old. For immediate local demonstrations only, `NOOR_TEST_PAYOUT_HOLD_DAYS=0` removes that wait; valid overrides are whole days from 0 to 365, and invalid values fall back to 30. A later return request marks all simulated entries for that order as held. Existing entries are idempotent and remain held on retry.

This gross-item simulation is not an entitlement calculation or a live payout policy. Real payout eligibility, commissions, delivery settlement, returns, disputes, accounting, provider integrations and operational controls must be designed and verified before enabling real transfers.
