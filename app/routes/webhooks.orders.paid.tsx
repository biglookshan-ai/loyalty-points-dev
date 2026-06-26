// orders/paid — the busiest hook. In one delivery we:
//   1. earn points on the spend (per-line multipliers from EarnRule),
//   2. add the first-order bonus if this is the customer's first order,
//   3. confirm any points the loyalty Function redeemed on this order,
//   4. re-sync the balance metafield so the Function sees the new number.
//
// Every write is idempotent on a per-order key, so Shopify's at-least-once
// delivery never double-grants or double-spends.

import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { earn } from "../models/points.server";
import { computeOrderPoints, loadActiveRules, type LineForEarn } from "../models/earn-rules.server";
import { redemptionProvider } from "../lib/redemption/provider";
import { syncBalanceMetafield } from "../models/loyalty-sync.server";
import { LOYALTY } from "../lib/loyalty-config";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const order = payload as OrderPaidPayload;

  // Guests (no account) can't hold points — nudge them to register elsewhere.
  const customerId = order.customer?.admin_graphql_api_id;
  if (!customerId || !admin) return new Response(null, { status: 200 });

  const orderId = order.admin_graphql_api_id;

  // 3) Confirm redemption first: consume the points the Function already discounted.
  const discountedMoney = loyaltyDiscountAmount(order);
  if (discountedMoney > 0) {
    await redemptionProvider.confirm({
      shop,
      customerId,
      orderId,
      discountedMoney,
      idempotencyKey: `redeem_${order.id}`,
    });
  }

  // 1) Earn on the post-discount line subtotals.
  const rules = await loadActiveRules(shop);
  const lines: LineForEarn[] = (order.line_items ?? []).map((li) => ({
    spend: lineSpend(li),
    productId: li.product_id ? `gid://shopify/Product/${li.product_id}` : "",
    collectionIds: [], // enrich via Admin API if collection-based rules are used
    tags: [],
    vendor: li.vendor ?? null,
  }));
  const earned = computeOrderPoints(rules, lines);
  if (earned > 0) {
    await earn({
      shop,
      customerId,
      amount: earned,
      source: "order_earn",
      orderId,
      idempotencyKey: `earn_${order.id}`,
    });
  }

  // 2) First-order bonus (orders_count == 1 means this is their first).
  if (LOYALTY.FIRST_ORDER_BONUS_POINTS > 0 && order.customer?.orders_count === 1) {
    await earn({
      shop,
      customerId,
      amount: LOYALTY.FIRST_ORDER_BONUS_POINTS,
      source: "first_order",
      orderId,
      idempotencyKey: `first_order_${order.customer.id}`,
    });
  }

  // 4) Mirror the new balance for the Function / storefront.
  await syncBalanceMetafield(admin, shop, customerId);
  return new Response(null, { status: 200 });
};

/** Post-discount amount actually paid for a line, in major currency units. */
function lineSpend(li: OrderLineItem): number {
  const base = Number(li.price) * (li.quantity ?? 0);
  const lineDiscount = (li.discount_allocations ?? []).reduce(
    (sum, d) => sum + Number(d.amount ?? 0),
    0,
  );
  return Math.max(0, base - lineDiscount);
}

/**
 * The slice of order-level discount that came from our loyalty Function.
 * Matched by the message we set in run.js ("Loyalty points: ...").
 */
function loyaltyDiscountAmount(order: OrderPaidPayload): number {
  return (order.discount_applications ?? [])
    .filter((d) => (d.title ?? d.description ?? "").startsWith("Loyalty points"))
    .reduce((sum, d) => {
      if (d.value_type === "fixed_amount") return sum + Number(d.value ?? 0);
      return sum;
    }, 0);
}

// --- Minimal shapes for the fields we read (orders/paid REST payload). ---
type OrderPaidPayload = {
  id: number;
  admin_graphql_api_id: string;
  line_items?: OrderLineItem[];
  discount_applications?: {
    title?: string;
    description?: string;
    value_type?: string;
    value?: string;
  }[];
  customer?: {
    id: number;
    admin_graphql_api_id: string;
    orders_count?: number;
  };
};

type OrderLineItem = {
  product_id?: number;
  price: string;
  quantity?: number;
  vendor?: string;
  discount_allocations?: { amount?: string }[];
};
