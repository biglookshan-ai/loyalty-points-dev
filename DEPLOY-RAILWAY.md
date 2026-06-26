# Deploying the Loyalty app to Railway

Railway hosts the **Remix admin app** (the embedded backend + webhooks + cron).
The discount **Function** lives on Shopify and ships with `shopify app deploy`
(not hosted on Railway).

## 1. Push this repo to GitHub

```bash
cd ~/loyalty-app
git remote add origin git@github.com:<you>/loyalty-app.git
git push -u origin main
```

## 2. Railway

1. New Project → **Deploy from GitHub repo** → pick `loyalty-app`.
2. Add a **PostgreSQL** plugin (New → Database → PostgreSQL).
3. On the app service → **Variables**, set:
   - `SHOPIFY_API_KEY` = `1bbededa13e47bd82ba502e9f8008fe1`
   - `SHOPIFY_API_SECRET` = (Dev Dashboard → app → API credentials / client secret)
   - `SCOPES` = `write_customers,read_orders,read_products,read_discounts,write_discounts`
   - `DATABASE_URL` = reference the Postgres plugin's `DATABASE_URL`
   - `SHOPIFY_APP_URL` = the service's public domain (set after the first deploy,
     e.g. `https://loyalty-app-production.up.railway.app`, then redeploy)
4. Railway builds the Dockerfile; `docker-start` runs `prisma migrate deploy`
   automatically on each deploy (creates the loyalty tables).

## 3. Point the Shopify app at Railway

In `shopify.app.toml` set (replace with your Railway domain):

```toml
application_url = "https://<service>.up.railway.app"

[auth]
redirect_urls = [
  "https://<service>.up.railway.app/auth/callback",
  "https://<service>.up.railway.app/auth/shopify/callback",
  "https://<service>.up.railway.app/api/auth/callback"
]
```

`automatically_update_urls_on_dev` is already `false`, so nothing overwrites
these. Then push the config + the Function to Shopify:

```bash
shopify app deploy
```

Open the app from the **test2** admin — it now loads from Railway. The first
load runs OAuth and writes a `Session` row; after that the Overview / Bonus
rules / Customer lookup pages work.

## 4. Redemption (after the admin works)

The order-discount Function was shipped by `shopify app deploy` in step 3. To
make redemption live you still need an **automatic order discount** node wired to
it (`discountAutomaticAppCreate`) and the storefront UI that sets the
`_redeem_points` cart attribute. Earning / signup / first-order / refund /
double-points all work as soon as the admin is up.

## 5. Points expiry cron

`scripts/expire-points.ts` must run daily. On Railway add a **Cron** service (or a
separate scheduled job) running `npm run expire` against the same `DATABASE_URL`.
