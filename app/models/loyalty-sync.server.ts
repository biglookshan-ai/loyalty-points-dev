// Mirrors the authoritative ledger balance onto a customer metafield. This
// metafield is the *trusted* number the discount Function caps redemptions
// against — the customer cannot edit it, so tampering with the cart attribute
// can never exceed their real balance.

import { LOYALTY } from "../lib/loyalty-config";
import { getBalance } from "./points.server";

type AdminGraphql = (
  query: string,
  options?: { variables?: Record<string, unknown> },
) => Promise<Response>;

const SET_METAFIELD = `#graphql
  mutation SetLoyaltyBalance($metafields: [MetafieldsSetInput!]!) {
    metafieldsSet(metafields: $metafields) {
      userErrors { field message }
    }
  }`;

/** Recompute the balance from the ledger and push it to the customer metafield. */
export async function syncBalanceMetafield(
  admin: { graphql: AdminGraphql },
  shop: string,
  customerId: string,
): Promise<number> {
  const balance = await getBalance(shop, customerId);
  const res = await admin.graphql(SET_METAFIELD, {
    variables: {
      metafields: [
        {
          ownerId: customerId,
          namespace: LOYALTY.METAFIELD.namespace,
          key: LOYALTY.METAFIELD.balanceKey,
          type: "number_integer",
          value: String(balance),
        },
      ],
    },
  });
  const body = (await res.json()) as {
    data?: { metafieldsSet?: { userErrors?: { message: string }[] } };
  };
  const errs = body.data?.metafieldsSet?.userErrors ?? [];
  if (errs.length) throw new Error(`metafieldsSet: ${errs.map((e) => e.message).join("; ")}`);
  return balance;
}
