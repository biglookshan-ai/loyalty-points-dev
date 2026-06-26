// @ts-check

/**
 * Order-discount Function for loyalty points redemption.
 *
 * Tamper-proof: the discount is bounded by the customer's `loyalty.points_balance`
 * metafield, which only the app backend writes. The `_redeem_points` cart
 * attribute is a *request*; the Function applies min(request, real balance), so a
 * shopper editing the attribute via the Ajax API still cannot exceed what they own.
 *
 * Conversion is fixed: 100 points == 1 unit of shop currency. Only whole-currency
 * amounts are discounted, capped at the cart subtotal.
 *
 * @typedef {import("../generated/api").RunInput} RunInput
 * @typedef {import("../generated/api").FunctionRunResult} FunctionRunResult
 */

const POINTS_PER_CURRENCY = 100;

/** @type {FunctionRunResult} */
const EMPTY = {
  discountApplicationStrategy: /** @type {any} */ ("FIRST"),
  discounts: [],
};

/** Parse a metafield/attribute value into a non-negative integer. */
function toInt(value) {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : 0;
}

/**
 * @param {RunInput} input
 * @returns {FunctionRunResult}
 */
export function run(input) {
  const cart = input?.cart;
  const requested = toInt(cart?.redeem?.value);
  const balance = toInt(cart?.buyerIdentity?.customer?.balance?.value);

  // Cap the request at the trusted balance, then at the subtotal in money terms.
  const usablePoints = Math.min(requested, balance);
  if (usablePoints < POINTS_PER_CURRENCY) return EMPTY; // nothing redeemable yet

  const subtotal = Number(cart?.cost?.subtotalAmount?.amount ?? 0);
  let amountOff = Math.floor(usablePoints / POINTS_PER_CURRENCY); // whole currency units
  amountOff = Math.min(amountOff, Math.floor(subtotal));
  if (amountOff <= 0) return EMPTY;

  return {
    discountApplicationStrategy: /** @type {any} */ ("FIRST"),
    discounts: [
      {
        message: `Loyalty points: -${amountOff}`,
        targets: [{ orderSubtotal: { excludedVariantIds: [] } }],
        value: { fixedAmount: { amount: amountOff.toFixed(2) } },
      },
    ],
  };
}
