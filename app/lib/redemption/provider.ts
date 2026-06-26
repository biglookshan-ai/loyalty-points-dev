// Redemption is pluggable on purpose. The asset engine (points.server) never
// learns which mechanism applies the discount, so switching from the Function
// to Shopify Store Credit (or one-time discount codes) later is a new class
// here and nothing else changes.
//
//   prepare()  — let the customer stage a redemption before checkout
//   confirm()  — on orders/paid, actually consume the points from the ledger
//   cancel()   — abandon a staged redemption
//
// The Function provider stages via a cart attribute that the storefront writes;
// the Function reads it and caps against the trusted balance metafield. The
// authoritative draw-down still happens server-side in confirm().

import { redeem } from "../../models/points.server";
import { pointsForMoney } from "../loyalty-config";

export interface RedemptionContext {
  shop: string;
  customerId: string;
}

export interface ConfirmInput {
  shop: string;
  customerId: string;
  orderId: string;
  /** Money discounted on this order by the loyalty Function, in major units. */
  discountedMoney: number;
  /** Stable key for idempotent draw-down (e.g. the order id). */
  idempotencyKey: string;
}

export interface RedemptionProvider {
  /** Validate the request up front; returns the points that would be spent. */
  prepare(ctx: RedemptionContext, points: number): Promise<{ ok: boolean; points: number }>;
  /** Book the spend against the ledger after the order is paid. */
  confirm(input: ConfirmInput): Promise<number>;
  /** Release a staged-but-unused redemption (no-op for the Function path). */
  cancel(ctx: RedemptionContext): Promise<void>;
}

/**
 * Active provider: Shopify discount Function. The discount is computed and
 * applied at checkout by the Function; here we only need to consume the points
 * once the order is actually paid, derived from the money it discounted.
 */
export class FunctionRedemptionProvider implements RedemptionProvider {
  async prepare(_ctx: RedemptionContext, points: number) {
    return { ok: points > 0, points };
  }

  async confirm(input: ConfirmInput): Promise<number> {
    if (input.discountedMoney <= 0) return 0;
    const points = pointsForMoney(input.discountedMoney);
    return redeem({
      shop: input.shop,
      customerId: input.customerId,
      points,
      orderId: input.orderId,
      idempotencyKey: input.idempotencyKey,
    });
  }

  async cancel(_ctx: RedemptionContext): Promise<void> {
    // The cart attribute lives with the (now-abandoned) cart; nothing to undo.
  }
}

export const redemptionProvider: RedemptionProvider = new FunctionRedemptionProvider();
