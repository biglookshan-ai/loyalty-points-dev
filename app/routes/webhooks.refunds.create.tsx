// refunds/create — claw back points earned on the refunded portion of an order.
// The refunds payload carries the refunded line items but NOT the parent order's
// customer/subtotal, so we fetch those from the Admin API. The refunded fraction
// is (refunded goods value / order subtotal); we remove that fraction of the
// points the order's earn-batches still hold. Idempotent on the refund id.

import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { reverseForRefund } from "../models/points.server";
import { syncBalanceMetafield } from "../models/loyalty-sync.server";

const ORDER_QUERY = `#graphql
  query RefundOrder($id: ID!) {
    order(id: $id) {
      subtotalPriceSet { shopMoney { amount } }
      customer { id }
    }
  }`;

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, payload, admin } = await authenticate.webhook(request);
  const refund = payload as RefundPayload;
  const orderId = refund.order_id ? `gid://shopify/Order/${refund.order_id}` : null;
  if (!orderId || !admin) return new Response(null, { status: 200 });

  const res = await admin.graphql(ORDER_QUERY, { variables: { id: orderId } });
  const { data } = (await res.json()) as {
    data?: { order?: { subtotalPriceSet?: { shopMoney?: { amount?: string } }; customer?: { id?: string } } };
  };
  const customerId = data?.order?.customer?.id;
  const orderSubtotal = Number(data?.order?.subtotalPriceSet?.shopMoney?.amount ?? 0);
  if (!customerId || orderSubtotal <= 0) return new Response(null, { status: 200 });

  const refundedGoods = (refund.refund_line_items ?? []).reduce(
    (sum, rli) => sum + Number(rli.subtotal ?? 0),
    0,
  );
  const fraction = refundedGoods / orderSubtotal;
  if (fraction <= 0) return new Response(null, { status: 200 });

  const removed = await reverseForRefund({
    shop,
    customerId,
    orderId,
    fraction,
    idempotencyKey: `refund_${refund.id}`,
  });

  if (removed > 0) await syncBalanceMetafield(admin, shop, customerId);
  return new Response(null, { status: 200 });
};

type RefundPayload = {
  id: number;
  order_id?: number;
  refund_line_items?: { subtotal?: string }[];
};
