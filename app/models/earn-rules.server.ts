// Data-driven multiplier resolution. Given an order's line items, work out how
// many points each line earns by finding the best-matching active EarnRule.
// Double-points, "3x on lenses this weekend", vendor boosts — all just rows.

import prisma from "../db.server";
import { pointsForSpend } from "../lib/loyalty-config";

export type LineForEarn = {
  /** post-discount line subtotal in major currency units (what they actually paid). */
  spend: number;
  productId: string; // gid://shopify/Product/...
  collectionIds: string[]; // gids the product belongs to
  tags: string[];
  vendor: string | null;
};

type Rule = {
  matchType: string;
  matchValue: string | null;
  multiplier: number;
  priority: number;
};

function ruleMatchesLine(rule: Rule, line: LineForEarn): boolean {
  switch (rule.matchType) {
    case "all":
      return true;
    case "product":
      return rule.matchValue === line.productId;
    case "collection":
      return !!rule.matchValue && line.collectionIds.includes(rule.matchValue);
    case "tag":
      return !!rule.matchValue && line.tags.includes(rule.matchValue);
    case "vendor":
      return rule.matchValue === line.vendor;
    default:
      return false;
  }
}

/** Active rules for the shop, valid at `now`, ordered so highest priority wins. */
export async function loadActiveRules(shop: string, now: Date = new Date()): Promise<Rule[]> {
  const rules = await prisma.earnRule.findMany({
    where: {
      shop,
      active: true,
      AND: [
        { OR: [{ startsAt: null }, { startsAt: { lte: now } }] },
        { OR: [{ endsAt: null }, { endsAt: { gte: now } }] },
      ],
    },
    orderBy: { priority: "desc" },
  });
  return rules.map((r) => ({
    matchType: r.matchType,
    matchValue: r.matchValue,
    multiplier: r.multiplier,
    priority: r.priority,
  }));
}

/** The multiplier for one line: highest-priority matching rule, else 1.0. */
export function multiplierForLine(rules: Rule[], line: LineForEarn): number {
  for (const rule of rules) {
    if (ruleMatchesLine(rule, line)) return rule.multiplier;
  }
  return 1;
}

/** Total points an order earns, summed per line with its own multiplier. */
export function computeOrderPoints(rules: Rule[], lines: LineForEarn[]): number {
  let total = 0;
  for (const line of lines) {
    total += pointsForSpend(line.spend, multiplierForLine(rules, line));
  }
  return total;
}
