// Daily expiry sweep. Run from a scheduler (Railway cron / GitHub Action / your
// Lark-driven job): `tsx scripts/expire-points.ts`.
//
// For each shop it zeroes every batch past its 12-month life, writes an `expire`
// ledger row per batch, and re-syncs the affected customers' balance metafields
// so the Function never offers expired points.
//
// Optional second pass (commented below): email customers whose points expire in
// ~7 days — this "use it or lose it" nudge is the single biggest repeat-purchase
// driver in a loyalty programme.

import prisma from "../app/db.server";
import { expireDueLots } from "../app/models/points.server";
import { syncBalanceMetafield } from "../app/models/loyalty-sync.server";
import { unauthenticated } from "../app/shopify.server";

async function main() {
  const shops = await prisma.session.findMany({
    distinct: ["shop"],
    select: { shop: true },
  });

  for (const { shop } of shops) {
    const touched = await expireDueLots(shop);
    if (touched.size === 0) continue;

    const { admin } = await unauthenticated.admin(shop);
    for (const customerId of touched) {
      try {
        await syncBalanceMetafield(admin, shop, customerId);
      } catch (e) {
        console.error(`[expire] metafield sync failed for ${customerId}:`, e);
      }
    }
    console.log(`[expire] ${shop}: expired lots for ${touched.size} customer(s)`);
  }

  // --- Optional: expiring-soon reminder (uncomment + wire your email sender) ---
  // const soon = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  // const expiring = await prisma.pointLot.findMany({
  //   where: { status: "active", remaining: { gt: 0 }, expiresAt: { gt: new Date(), lte: soon } },
  // });
  // ...group by customer, send "X points expire on <date>" email...
}

main()
  .then(() => process.exit(0))
  .catch((e) => {
    console.error(e);
    process.exit(1);
  });
