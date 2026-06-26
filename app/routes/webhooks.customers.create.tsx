// customers/create — grant the one-off signup bonus. Idempotent on the customer
// id, so a redelivered create event never grants the bonus twice.

import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { earn } from "../models/points.server";
import { syncBalanceMetafield } from "../models/loyalty-sync.server";
import { LOYALTY } from "../lib/loyalty-config";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const customer = payload as { id: number; admin_graphql_api_id: string };

  if (LOYALTY.SIGNUP_BONUS_POINTS <= 0 || !admin) {
    return new Response(null, { status: 200 });
  }

  const customerId = customer.admin_graphql_api_id;
  const granted = await earn({
    shop,
    customerId,
    amount: LOYALTY.SIGNUP_BONUS_POINTS,
    source: "signup",
    idempotencyKey: `signup_${customer.id}`,
  });

  if (granted) await syncBalanceMetafield(admin, shop, customerId);
  return new Response(null, { status: 200 });
};
