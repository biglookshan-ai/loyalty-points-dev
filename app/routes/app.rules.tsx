// Manage EarnRule rows — the data-driven multipliers (double points etc.).
// Create / toggle / delete. Matching: all | product | collection | tag | vendor.

import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData, useSubmit, Form } from "@remix-run/react";
import { useState } from "react";
import {
  Page,
  Layout,
  Card,
  BlockStack,
  InlineStack,
  Text,
  TextField,
  Select,
  Button,
  DataTable,
  Badge,
  Banner,
} from "@shopify/polaris";

import { authenticate } from "../shopify.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const rules = await prisma.earnRule.findMany({
    where: { shop: session.shop },
    orderBy: [{ priority: "desc" }, { createdAt: "desc" }],
  });
  return {
    rules: rules.map((r) => ({
      id: r.id,
      name: r.name,
      matchType: r.matchType,
      matchValue: r.matchValue,
      multiplier: r.multiplier,
      priority: r.priority,
      active: r.active,
      starts: r.startsAt?.toISOString().slice(0, 10) ?? "",
      ends: r.endsAt?.toISOString().slice(0, 10) ?? "",
    })),
  };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  const shop = session.shop;
  const fd = await request.formData();
  const intent = String(fd.get("intent"));

  if (intent === "delete") {
    await prisma.earnRule.deleteMany({ where: { id: String(fd.get("id")), shop } });
    return { ok: true };
  }
  if (intent === "toggle") {
    const rule = await prisma.earnRule.findFirst({
      where: { id: String(fd.get("id")), shop },
    });
    if (rule) {
      await prisma.earnRule.update({
        where: { id: rule.id },
        data: { active: !rule.active },
      });
    }
    return { ok: true };
  }

  // create
  const startsRaw = String(fd.get("starts") || "");
  const endsRaw = String(fd.get("ends") || "");
  await prisma.earnRule.create({
    data: {
      shop,
      name: String(fd.get("name") || "Untitled rule"),
      matchType: String(fd.get("matchType") || "all"),
      matchValue: String(fd.get("matchValue") || "") || null,
      multiplier: Number(fd.get("multiplier") || 2),
      priority: Number(fd.get("priority") || 0),
      startsAt: startsRaw ? new Date(startsRaw) : null,
      endsAt: endsRaw ? new Date(endsRaw) : null,
    },
  });
  return { ok: true };
};

const MATCH_OPTIONS = [
  { label: "All products", value: "all" },
  { label: "Product (gid)", value: "product" },
  { label: "Collection (gid)", value: "collection" },
  { label: "Tag", value: "tag" },
  { label: "Vendor", value: "vendor" },
];

export default function Rules() {
  const { rules } = useLoaderData<typeof loader>();
  const submit = useSubmit();

  const [name, setName] = useState("");
  const [matchType, setMatchType] = useState("all");
  const [matchValue, setMatchValue] = useState("");
  const [multiplier, setMultiplier] = useState("2");
  const [priority, setPriority] = useState("0");
  const [starts, setStarts] = useState("");
  const [ends, setEnds] = useState("");

  const rowAction = (intent: string, id: string) => {
    const fd = new FormData();
    fd.set("intent", intent);
    fd.set("id", id);
    submit(fd, { method: "post" });
  };

  const rows = rules.map((r) => [
    r.name,
    <Badge key={r.id} tone={r.active ? "success" : undefined}>
      {r.active ? "Active" : "Off"}
    </Badge>,
    r.matchType === "all" ? "All products" : `${r.matchType}: ${r.matchValue ?? ""}`,
    `${r.multiplier}×`,
    String(r.priority),
    r.starts || r.ends ? `${r.starts || "…"} → ${r.ends || "…"}` : "Always",
    <InlineStack key={`a-${r.id}`} gap="200">
      <Button size="slim" onClick={() => rowAction("toggle", r.id)}>
        {r.active ? "Disable" : "Enable"}
      </Button>
      <Button size="slim" tone="critical" onClick={() => rowAction("delete", r.id)}>
        Delete
      </Button>
    </InlineStack>,
  ]);

  return (
    <Page title="Bonus rules">
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="300">
              <Text as="h2" variant="headingMd">
                New rule
              </Text>
              <Banner tone="info">
                Highest-priority matching rule wins per line item. Base earn is 1×;
                a 2× rule doubles points for matching products. Leave dates empty for
                an always-on rule, or set a window for a limited promo.
              </Banner>
              <Form method="post">
                <input type="hidden" name="intent" value="create" />
                <BlockStack gap="300">
                  <InlineStack gap="300" wrap>
                    <TextField label="Name" name="name" value={name} onChange={setName} autoComplete="off" />
                    <Select label="Match" name="matchType" options={MATCH_OPTIONS} value={matchType} onChange={setMatchType} />
                    {matchType !== "all" && (
                      <TextField
                        label="Match value"
                        name="matchValue"
                        value={matchValue}
                        onChange={setMatchValue}
                        autoComplete="off"
                        helpText="Product/Collection gid, or a tag/vendor string"
                      />
                    )}
                    <TextField label="Multiplier" name="multiplier" type="number" value={multiplier} onChange={setMultiplier} autoComplete="off" />
                    <TextField label="Priority" name="priority" type="number" value={priority} onChange={setPriority} autoComplete="off" />
                    <TextField label="Starts" name="starts" type="date" value={starts} onChange={setStarts} autoComplete="off" />
                    <TextField label="Ends" name="ends" type="date" value={ends} onChange={setEnds} autoComplete="off" />
                  </InlineStack>
                  <InlineStack>
                    <Button submit variant="primary">
                      Add rule
                    </Button>
                  </InlineStack>
                </BlockStack>
              </Form>
            </BlockStack>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card padding="0">
            <DataTable
              columnContentTypes={["text", "text", "text", "text", "numeric", "text", "text"]}
              headings={["Name", "Status", "Applies to", "Multiplier", "Priority", "Window", "Actions"]}
              rows={rows}
            />
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
