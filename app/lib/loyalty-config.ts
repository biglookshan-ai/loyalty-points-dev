// Single source of truth for the loyalty programme's economics and namespaces.
// Everything tunable lives here so the rest of the code never hard-codes a rate.
//
// Locked decisions (2026-06):
//   - Earn:   £1 spent  -> 1 point      (base rate)
//   - Redeem: 100 points -> £1 off      (= 1% effective cash-back)
//   - Expiry: each earned batch expires 12 months after it lands (rolling)

export const LOYALTY = {
  /** Points granted per 1.00 unit of shop currency spent (subtotal, post-discount). */
  EARN_RATE_PER_CURRENCY: 1,

  /** How many points are worth one unit of shop currency when redeeming. */
  POINTS_PER_CURRENCY: 100,

  /** A batch (lot) of points lives this many months from the day it is earned. */
  EXPIRY_MONTHS: 12,

  /** One-off bonuses. Set to 0 to disable a mode. (£1 == 100 pts here.) */
  SIGNUP_BONUS_POINTS: 100, // new-account registration
  FIRST_ORDER_BONUS_POINTS: 100, // first completed order

  /** Metafield the Function and the storefront read for the live balance. */
  METAFIELD: {
    namespace: "loyalty",
    balanceKey: "points_balance", // number_integer, mirror of the ledger
  },

  /** Cart attribute the storefront writes to request a redemption. */
  REDEEM_ATTRIBUTE: "_redeem_points",
} as const;

/** Currency minor-unit math is avoided: points are integers, money is in major units. */
export function pointsForSpend(spend: number, multiplier = 1): number {
  return Math.floor(spend * LOYALTY.EARN_RATE_PER_CURRENCY * multiplier);
}

/** Convert a points balance into the redeemable money value (whole currency units). */
export function redeemableMoney(points: number): number {
  return Math.floor(points / LOYALTY.POINTS_PER_CURRENCY);
}

/** Money value -> the exact points it consumes. */
export function pointsForMoney(money: number): number {
  return money * LOYALTY.POINTS_PER_CURRENCY;
}

export function addMonths(date: Date, months: number): Date {
  const d = new Date(date);
  d.setMonth(d.getMonth() + months);
  return d;
}
