// The points asset engine. Pure ledger + lot accounting — it knows nothing about
// Shopify discounts, webhooks or HTTP. Everything goes through here so the
// invariant "balance == sum(active lot remaining) == sum(ledger delta)" holds.

import type { Prisma, PrismaClient } from "@prisma/client";
import prisma from "../db.server";
import { LOYALTY, addMonths } from "../lib/loyalty-config";

type Tx = Prisma.TransactionClient | PrismaClient;

/** Live balance: points sitting in batches that are still active and unexpired. */
export async function getBalance(
  shop: string,
  customerId: string,
  db: Tx = prisma,
  now: Date = new Date(),
): Promise<number> {
  const agg = await db.pointLot.aggregate({
    _sum: { remaining: true },
    where: { shop, customerId, status: "active", expiresAt: { gt: now } },
  });
  return agg._sum.remaining ?? 0;
}

/**
 * Grant points as a new batch. Idempotent on `idempotencyKey`: a redelivered
 * webhook with the same key is a no-op, so points are never double-granted.
 * Returns true if it actually granted, false if it was a duplicate.
 */
export async function earn(params: {
  shop: string;
  customerId: string;
  amount: number;
  source: string; // signup | first_order | order_earn | bonus | manual
  orderId?: string;
  idempotencyKey: string;
  earnedAt?: Date;
}): Promise<boolean> {
  if (params.amount <= 0) return false;
  const earnedAt = params.earnedAt ?? new Date();

  try {
    await prisma.$transaction(async (tx) => {
      const lot = await tx.pointLot.create({
        data: {
          shop: params.shop,
          customerId: params.customerId,
          earnedAt,
          expiresAt: addMonths(earnedAt, LOYALTY.EXPIRY_MONTHS),
          originalAmount: params.amount,
          remaining: params.amount,
          source: params.source,
          sourceOrderId: params.orderId,
        },
      });
      // The unique idempotencyKey makes this insert the concurrency guard: a
      // duplicate event throws P2002 and the whole transaction rolls back.
      await tx.pointLedger.create({
        data: {
          shop: params.shop,
          customerId: params.customerId,
          lotId: lot.id,
          delta: params.amount,
          type: params.source === "order_earn" ? "earn" : params.source,
          orderId: params.orderId,
          idempotencyKey: params.idempotencyKey,
        },
      });
    });
    return true;
  } catch (e) {
    if (isUniqueViolation(e)) return false; // already processed — ignore
    throw e;
  }
}

/**
 * Spend `points`, drawing from batches that expire soonest first (FIFO by
 * expiry — best for the customer). Idempotent on `idempotencyKey`. If the live
 * balance is below `points` it consumes whatever is available and records the
 * shortfall in metadata (the Function already capped the discount at the
 * mirrored balance, so a shortfall here means a rare race, not a missing guard).
 * Returns the number of points actually consumed.
 */
export async function redeem(params: {
  shop: string;
  customerId: string;
  points: number;
  orderId: string;
  idempotencyKey: string;
}): Promise<number> {
  if (params.points <= 0) return 0;

  // Idempotency pre-check outside the lock keeps the common (duplicate) path cheap.
  const seen = await prisma.pointLedger.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  });
  if (seen) return Math.abs(seen.delta);

  return prisma.$transaction(async (tx) => {
    const now = new Date();
    const lots = await tx.pointLot.findMany({
      where: {
        shop: params.shop,
        customerId: params.customerId,
        status: "active",
        expiresAt: { gt: now },
        remaining: { gt: 0 },
      },
      orderBy: { expiresAt: "asc" }, // soonest-to-expire first
    });

    let toSpend = params.points;
    let consumed = 0;
    for (const lot of lots) {
      if (toSpend <= 0) break;
      const take = Math.min(lot.remaining, toSpend);
      await tx.pointLot.update({
        where: { id: lot.id },
        data: {
          remaining: lot.remaining - take,
          status: lot.remaining - take === 0 ? "depleted" : "active",
        },
      });
      toSpend -= take;
      consumed += take;
    }

    try {
      await tx.pointLedger.create({
        data: {
          shop: params.shop,
          customerId: params.customerId,
          delta: -consumed,
          type: "redeem",
          orderId: params.orderId,
          idempotencyKey: params.idempotencyKey,
          metadata:
            toSpend > 0 ? { requested: params.points, shortfall: toSpend } : undefined,
        },
      });
    } catch (e) {
      if (isUniqueViolation(e)) {
        // Lost a race: another delivery already booked it. Roll back our lot
        // edits by throwing — the transaction undoes the draw-down.
        throw new RedeemAlreadyBooked();
      }
      throw e;
    }
    return consumed;
  }).catch((e) => {
    if (e instanceof RedeemAlreadyBooked) {
      return prisma.pointLedger
        .findUnique({ where: { idempotencyKey: params.idempotencyKey } })
        .then((l) => (l ? Math.abs(l.delta) : 0));
    }
    throw e;
  });
}

/**
 * Claw back points that were earned on an order being refunded. Removes from the
 * batches that order created (those still holding remaining points), proportional
 * to the refunded fraction. Allows the balance to absorb the loss; if points were
 * already spent the lot has less to take and the shortfall is simply unrecoverable.
 */
export async function reverseForRefund(params: {
  shop: string;
  customerId: string;
  orderId: string;
  fraction: number; // 0..1 of the order's earned points to remove
  idempotencyKey: string;
}): Promise<number> {
  const fraction = Math.min(1, Math.max(0, params.fraction));
  if (fraction <= 0) return 0;

  const seen = await prisma.pointLedger.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  });
  if (seen) return Math.abs(seen.delta);

  return prisma.$transaction(async (tx) => {
    const lots = await tx.pointLot.findMany({
      where: {
        shop: params.shop,
        customerId: params.customerId,
        sourceOrderId: params.orderId,
        source: { in: ["order_earn", "first_order"] },
      },
    });

    let removed = 0;
    for (const lot of lots) {
      const target = Math.round(lot.originalAmount * fraction);
      const take = Math.min(lot.remaining, target);
      if (take <= 0) continue;
      await tx.pointLot.update({
        where: { id: lot.id },
        data: {
          remaining: lot.remaining - take,
          status: lot.remaining - take === 0 ? "depleted" : lot.status,
        },
      });
      removed += take;
    }

    await tx.pointLedger.create({
      data: {
        shop: params.shop,
        customerId: params.customerId,
        delta: -removed,
        type: "refund_reverse",
        orderId: params.orderId,
        idempotencyKey: params.idempotencyKey,
        metadata: { fraction },
      },
    });
    return removed;
  });
}

/**
 * Expire every batch whose time is up. Run from a daily cron. Writes one
 * `expire` ledger row per batch so the audit trail explains the drop. Returns
 * the set of customers whose balance changed (so callers can re-sync metafields).
 */
export async function expireDueLots(
  shop: string,
  now: Date = new Date(),
): Promise<Set<string>> {
  const due = await prisma.pointLot.findMany({
    where: { shop, status: "active", expiresAt: { lte: now }, remaining: { gt: 0 } },
  });

  const touched = new Set<string>();
  for (const lot of due) {
    await prisma.$transaction(async (tx) => {
      await tx.pointLot.update({
        where: { id: lot.id },
        data: { remaining: 0, status: "expired" },
      });
      await tx.pointLedger.create({
        data: {
          shop: lot.shop,
          customerId: lot.customerId,
          lotId: lot.id,
          delta: -lot.remaining,
          type: "expire",
          idempotencyKey: `expire_${lot.id}`,
          metadata: { expiredAt: now.toISOString() },
        },
      });
    });
    touched.add(lot.customerId);
  }
  return touched;
}

class RedeemAlreadyBooked extends Error {}

function isUniqueViolation(e: unknown): boolean {
  return (
    typeof e === "object" &&
    e !== null &&
    "code" in e &&
    (e as { code?: string }).code === "P2002"
  );
}
