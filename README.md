# CineGearPro Loyalty (积分系统)

Self-hosted Shopify loyalty points app. Earn on spend, bonus on signup/first order,
double-points via rules, **100 points = £1** redeemed automatically at checkout by a
discount Function, points expire **12 months** after they're earned.

## Economics (locked) — `app/lib/loyalty-config.ts`

| Knob | Value |
|---|---|
| Earn rate | 1 point / £1 spent (post-discount subtotal) |
| Redeem | 100 points = £1 (1% effective cash-back) |
| Expiry | 12 months, rolling per batch |
| Signup bonus | 100 pts (set 0 to disable) |
| First-order bonus | 100 pts (set 0 to disable) |

## Architecture

```
customers/create ─┐
orders/paid ──────┼─► earn engine (EarnRule multipliers) ─► PointLot ─► metafield mirror
refunds/create ───┘                                            │
shopper opts in ─► cart attr _redeem_points ─► Function caps at metafield balance ─► £ off
orders/paid ─► redemptionProvider.confirm() ─► FIFO draw-down from PointLot ─► PointLedger
daily cron ─► expireDueLots() ─► expire ledger rows + (optional) expiring-soon email
```

- **`PointLot` + `PointLedger`** are the asset core (source of truth). `PointLot.remaining`
  is the live balance; `PointLedger` is the append-only audit. They must reconcile.
- **`EarnRule`** drives double/triple points (product / collection / tag / vendor / all,
  with optional promo window). No multipliers are hard-coded.
- **Redemption is an adapter** (`app/lib/redemption/provider.ts`). Today =
  `FunctionRedemptionProvider`. Swapping to Store Credit later = one new class.
- **Tamper-proofing**: the Function caps every redemption at the customer's
  `loyalty.points_balance` metafield, which only the backend writes. Editing the
  cart attribute can't exceed the real balance.

## Files in this drop

| File | Role |
|---|---|
| `prisma/schema.prisma` | Session + PointLot + PointLedger + EarnRule |
| `app/lib/loyalty-config.ts` | all tunables |
| `app/models/points.server.ts` | earn / redeem (FIFO) / expire / refund claw-back |
| `app/models/earn-rules.server.ts` | multiplier resolution |
| `app/models/loyalty-sync.server.ts` | balance → customer metafield |
| `app/lib/redemption/provider.ts` | redemption adapter (Function impl) |
| `app/routes/webhooks.orders.paid.tsx` | earn + first-order bonus + confirm redeem |
| `app/routes/webhooks.customers.create.tsx` | signup bonus |
| `app/routes/webhooks.refunds.create.tsx` | refund claw-back |
| `extensions/loyalty-discount/` | order-discount Function |
| `scripts/expire-points.ts` | daily expiry sweep |

## Wiring into a fresh scaffold

This drop is the **domain core**, designed to sit on the same stack as
`bundle-addon-app` (Remix + shopify-app-remix 4.1 + Prisma/Postgres). To get a
runnable app:

1. `shopify app init` (Remix template) → copy these files in over the generated ones.
2. Add scopes in `shopify.app.toml`: `read_products,write_customers,read_orders,read_discounts,write_discounts`.
3. Register webhook subscriptions for `orders/paid`, `customers/create`, `refunds/create`.
4. `prisma migrate dev` to create the tables.
5. In the Function dir: `npm run typegen` then `npm run build` (validates `run.graphql`/`run.js`
   against the live Function schema for the pinned `api_version`).
6. Create one **automatic order discount** wired to the `loyalty-discount` Function
   (via `discountAutomaticAppCreate`) so the Function actually runs at checkout.
7. Build the storefront piece: an account/cart UI block that sets the
   `_redeem_points` cart attribute, plus a "You have N points (≈ £X)" display reading
   the `loyalty.points_balance` metafield.
8. Schedule `scripts/expire-points.ts` daily.

## Known follow-ups (left as TODO in code)

- `orders/paid` earn currently passes empty `collectionIds`/`tags` per line. Enrich
  via Admin API only if you add collection/tag-based EarnRules.
- The expiring-soon reminder email in `expire-points.ts` is stubbed — wiring it is
  the highest-ROI retention lever.
