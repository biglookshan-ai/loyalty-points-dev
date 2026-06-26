// Overview dashboard: programme-wide points stats + recent ledger activity.

import type { LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineGrid,
  Text,
  DataTable,
  Badge,
  EmptyState,
} from "@shopify/polaris";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";
import { LOYALTY, redeemableMoney } from "../lib/loyalty-config";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const now = new Date();

  const [outstanding, members, ledgerSums, recent] = await Promise.all([
    prisma.pointLot.aggregate({
      _sum: { remaining: true },
      where: { shop, status: "active", expiresAt: { gt: now } },
    }),
    prisma.pointLot.findMany({
      where: { shop, status: "active", remaining: { gt: 0 }, expiresAt: { gt: now } },
      distinct: ["customerId"],
      select: { customerId: true },
    }),
    prisma.pointLedger.groupBy({
      by: ["type"],
      where: { shop },
      _sum: { delta: true },
    }),
    prisma.pointLedger.findMany({
      where: { shop },
      orderBy: { createdAt: "desc" },
      take: 20,
    }),
  ]);

  const sumByType = (t: string) =>
    Math.abs(ledgerSums.find((g) => g.type === t)?._sum.delta ?? 0);

  return {
    outstanding: outstanding._sum.remaining ?? 0,
    members: members.length,
    redeemed: sumByType("redeem"),
    expired: sumByType("expire"),
    recent: recent.map((r) => ({
      id: r.id,
      type: r.type,
      delta: r.delta,
      customerId: r.customerId,
      createdAt: r.createdAt.toISOString(),
    })),
  };
};

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <Card>
      <BlockStack gap="100">
        <Text as="span" variant="bodySm" tone="subdued">
          {label}
        </Text>
        <Text as="span" variant="heading2xl">
          {value}
        </Text>
        {sub ? (
          <Text as="span" variant="bodySm" tone="subdued">
            {sub}
          </Text>
        ) : null}
      </BlockStack>
    </Card>
  );
}

const TONE: Record<string, "success" | "info" | "warning" | "critical"> = {
  earn: "success",
  signup: "success",
  first_order: "success",
  bonus: "success",
  redeem: "info",
  expire: "warning",
  refund_reverse: "critical",
};

export default function Index() {
  const { outstanding, members, redeemed, expired, recent } = useLoaderData<typeof loader>();

  const rows = recent.map((r) => [
    <Badge key={r.id} tone={TONE[r.type] ?? "info"}>
      {r.type}
    </Badge>,
    `${r.delta > 0 ? "+" : ""}${r.delta}`,
    r.customerId.replace("gid://shopify/Customer/", "#"),
    new Date(r.createdAt).toLocaleString(),
  ]);

  return (
    <Page title="Loyalty overview">
      <Layout>
        <Layout.Section>
          <InlineGrid columns={{ xs: 1, sm: 2, md: 4 }} gap="400">
            <Stat
              label="Outstanding points"
              value={outstanding.toLocaleString()}
              sub={`≈ £${redeemableMoney(outstanding).toLocaleString()} redeemable`}
            />
            <Stat label="Members with points" value={members.toLocaleString()} />
            <Stat
              label="Points redeemed (all time)"
              value={redeemed.toLocaleString()}
            />
            <Stat label="Points expired" value={expired.toLocaleString()} />
          </InlineGrid>
        </Layout.Section>

        <Layout.Section>
          <Card padding="0">
            <Box>
              <Text as="h2" variant="headingMd">
                Recent activity
              </Text>
            </Box>
            {rows.length ? (
              <DataTable
                columnContentTypes={["text", "numeric", "text", "text"]}
                headings={["Type", "Points", "Customer", "When"]}
                rows={rows}
              />
            ) : (
              <EmptyState heading="No activity yet" image="">
                <p>
                  Points appear here as customers register, order, and redeem. Earn
                  rate: £1 = {LOYALTY.EARN_RATE_PER_CURRENCY} pt · Redeem:{" "}
                  {LOYALTY.POINTS_PER_CURRENCY} pts = £1.
                </p>
              </EmptyState>
            )}
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}

// Small padded wrapper (Polaris Box import kept local to avoid an extra import line).
function Box({ children }: { children: React.ReactNode }) {
  return <div style={{ padding: "var(--p-space-400)" }}>{children}</div>;
}
