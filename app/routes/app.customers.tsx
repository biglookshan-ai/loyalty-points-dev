// Customer lookup: see a customer's balance, batches (with expiry) and ledger,
// plus a manual grant button for quick testing on a dev store.

import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, Form } from "@remix-run/react";
import { useState } from "react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineStack,
  Text,
  TextField,
  Button,
  DataTable,
  Banner,
} from "@shopify/polaris";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { earn, getBalance } from "../models/points.server";
import { syncBalanceMetafield } from "../models/loyalty-sync.server";
import { redeemableMoney } from "../lib/loyalty-config";

/** Accept "123", "gid://shopify/Customer/123", or empty. Returns a gid or null. */
function toCustomerGid(raw: string): string | null {
  const v = raw.trim();
  if (!v) return null;
  if (v.startsWith("gid://shopify/Customer/")) return v;
  if (/^\d+$/.test(v)) return `gid://shopify/Customer/${v}`;
  return null;
}

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const url = new URL(request.url);
  const query = url.searchParams.get("customer") ?? "";
  const customerId = toCustomerGid(query);
  if (!customerId) return { query, customerId: null, balance: 0, lots: [], ledger: [] };

  const [balance, lots, ledger] = await Promise.all([
    getBalance(session.shop, customerId),
    prisma.pointLot.findMany({
      where: { shop: session.shop, customerId },
      orderBy: { expiresAt: "asc" },
      take: 50,
    }),
    prisma.pointLedger.findMany({
      where: { shop: session.shop, customerId },
      orderBy: { createdAt: "desc" },
      take: 50,
    }),
  ]);

  return {
    query,
    customerId,
    balance,
    lots: lots.map((l) => ({
      id: l.id,
      remaining: l.remaining,
      original: l.originalAmount,
      source: l.source,
      status: l.status,
      expiresAt: l.expiresAt.toISOString().slice(0, 10),
    })),
    ledger: ledger.map((l) => ({
      id: l.id,
      type: l.type,
      delta: l.delta,
      createdAt: l.createdAt.toISOString(),
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session, admin } = await authenticate.admin(request);
  const fd = await request.formData();
  const customerId = toCustomerGid(String(fd.get("customer") || ""));
  const amount = Number(fd.get("amount") || 0);
  if (!customerId || amount <= 0) return { ok: false };

  await earn({
    shop: session.shop,
    customerId,
    amount,
    source: "manual",
    idempotencyKey: `manual_${customerId}_${Date.now()}`,
  });
  await syncBalanceMetafield(admin, session.shop, customerId);
  return { ok: true };
};

export default function Customers() {
  const data = useLoaderData<typeof loader>();
  const [query, setQuery] = useState(data.query);
  const [amount, setAmount] = useState("100");

  return (
    <Page title="Customer lookup">
      <Layout>
        <Layout.Section>
          <Card>
            <Form method="get">
              <InlineStack gap="300" blockAlign="end">
                <TextField
                  label="Customer id or gid"
                  name="customer"
                  value={query}
                  onChange={setQuery}
                  autoComplete="off"
                  helpText="e.g. 8123456789 or gid://shopify/Customer/8123456789"
                />
                <Button submit variant="primary">
                  Look up
                </Button>
              </InlineStack>
            </Form>
          </Card>
        </Layout.Section>

        {data.customerId && (
          <>
            <Layout.Section>
              <Card>
                <BlockStack gap="200">
                  <Text as="span" variant="bodySm" tone="subdued">
                    Balance
                  </Text>
                  <Text as="span" variant="heading2xl">
                    {data.balance.toLocaleString()} pts
                  </Text>
                  <Text as="span" variant="bodySm" tone="subdued">
                    ≈ £{redeemableMoney(data.balance).toLocaleString()} redeemable
                  </Text>
                  <Form method="post">
                    <input type="hidden" name="customer" value={data.customerId} />
                    <InlineStack gap="300" blockAlign="end">
                      <TextField
                        label="Manual grant (testing)"
                        name="amount"
                        type="number"
                        value={amount}
                        onChange={setAmount}
                        autoComplete="off"
                      />
                      <Button submit>Grant points</Button>
                    </InlineStack>
                  </Form>
                </BlockStack>
              </Card>
            </Layout.Section>

            <Layout.Section>
              <Card padding="0">
                {data.lots.length ? (
                  <DataTable
                    columnContentTypes={["text", "numeric", "numeric", "text", "text"]}
                    headings={["Source", "Remaining", "Original", "Status", "Expires"]}
                    rows={data.lots.map((l) => [
                      l.source,
                      l.remaining,
                      l.original,
                      l.status,
                      l.expiresAt,
                    ])}
                  />
                ) : (
                  <Banner>No batches for this customer.</Banner>
                )}
              </Card>
            </Layout.Section>

            <Layout.Section>
              <Card padding="0">
                <DataTable
                  columnContentTypes={["text", "numeric", "text"]}
                  headings={["Type", "Delta", "When"]}
                  rows={data.ledger.map((l) => [
                    l.type,
                    `${l.delta > 0 ? "+" : ""}${l.delta}`,
                    new Date(l.createdAt).toLocaleString(),
                  ])}
                />
              </Card>
            </Layout.Section>
          </>
        )}
      </Layout>
    </Page>
  );
}
