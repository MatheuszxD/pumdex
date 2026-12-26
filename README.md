# Pumdex

Memecoin screener (Solana, Ethereum, Base and BNB Chain) with paid token profiles.

## Run it on your computer

1. Install Node.js LTS (22.13 or newer): https://nodejs.org
2. Windows: double-click `start.bat`.
   Mac or Linux: run `cp .env.example .env`, then `node local.js` in this folder.
3. Open http://localhost:3000

There is nothing else to install, unless you use Postgres (then run `npm install` once).

## Turn on profile sales

Edit the `.env` file and restart:

| Field | What to enter |
|---|---|
| `WALLET_SOLANA`, `WALLET_EVM` | Your wallet's **public** address. Never the private key or recovery phrase. |
| `PRICE_USD` | Profile price in US dollars, 0.50 by default |
| `UPDATE_PRICE_USD` | Price to change a published profile, 0.50 by default |
| `ADMIN_PASSWORD` | Password for `/admin`, 12 characters or more |
| `SITE_NAME` | Site name |

How it works:

1. The token owner fills in the profile at `/pay` and gets a unique amount with 9 decimals.
2. They pay straight to your wallet and enter the transaction hash.
3. The server checks the recipient, exact amount, success and date on the blockchain. Each transaction counts for one order only.
4. The order shows up in `/admin` for you to publish or reject.

Updates: the owner opens their order link and clicks "Update profile". A paid order from anyone else for a token that already has a profile always waits for your review, even with `AUTO_APPROVE=true`, and `/admin` marks it as a replacement.

Limits of this version:

- The system does not confirm that the payer owns the token. Check the links before publishing: fake profiles lead to scam sites.
- Refunds are manual, from your wallet.
- Payments sent through a contract (multisig wallets, some exchanges) or with a different amount are not recognized automatically. If the money arrived, use "Mark as paid" in the admin panel.
- Buy one profile yourself before you announce it, to see the payment arrive.

## Market data

With `COINGECKO_PLAN=keyless` the site works without an account, but with few calls per minute. Good for testing, not for a public launch.
To launch, get a plan with a commercial license at https://www.coingecko.com/en/api/pricing and set `COINGECKO_PLAN=pro` and `COINGECKO_API_KEY`.
Keep the CoinGecko and GeckoTerminal credit in the footer: the license requires it.

Data refreshes every 30 to 60 seconds. Usage depends on how many different pairs are opened, since all visitors share one cache.

## Pump.fun launches

The `/pump` page lists every token the moment it is created on Pump.fun, with its photo. The feed comes from PumpPortal (https://pumpportal.fun), an independent service that is not affiliated with Pump.fun.

- The server must be running to record launches. Tokens created while it is off are not recovered, except for a few recent ones loaded at startup.
- Launches are kept for 48 hours (`LAUNCH_HOURS`).
- The market cap shown is the one at launch. The current price is on the token page once market data is available.
- Photos come from IPFS and can take a few seconds. For a public launch, set your own `IPFS_GATEWAY`: the public ones have limits.
- Nobody reviews names and photos before they show up. Use "Hidden tokens" in `/admin` to remove offensive images, scams or stolen brands.
- If the page never says "Live", get a free key at PumpPortal and set `PUMPPORTAL_API_KEY`. Use a key with an empty wallet: that key can move its funds.
- Set `PUMP_FEED=false` to turn it off.

## Your own server (VPS)

`server/install.sh` sets up a fresh Ubuntu 24.04 server: Node.js, HTTPS, firewall, automatic restart and daily backups of the orders. It asks for the domain, wallets, prices and CoinGecko key, then prints the admin password.

- Windows: double-click `server/install-on-vps.bat` and type the server's IP address and root password.
- Mac or Linux: copy this folder to the server and run `bash server/install.sh` as root.
- To update the site or change a setting, run it again. Orders and settings are kept.

Backups stay in `/var/backups/pumdex` for 14 days. Download a copy now and then.

## Render (free to start)

`render.yaml` sets up the web service. It needs this folder in a Git repository and a Postgres database (Neon works): put its address in `DATABASE_URL`, or profile sales stay closed.
The free service sleeps after 15 minutes without visits, and the next visitor waits about a minute. Move to a paid instance when you can.
`/admin` password: see `ADMIN_PASSWORD` in the service's Environment tab.

## Vercel

`vercel.json` and `api/` are ready for Vercel. Profile sales open there once these exist in the project's environment variables:

- `DATABASE_URL`: a Postgres database (created in the project's Storage tab, it is filled in for you)
- `WALLET_SOLANA` and/or `WALLET_EVM`: your public receiving address
- `ADMIN_PASSWORD`: 12 characters or more
- `PRICE_USD` and `UPDATE_PRICE_USD`: optional, 0.50 each by default

Redeploy after changing any of them. Vercel's free Hobby plan does not allow commercial use, so selling requires Pro.
Launches are collected while someone has the `/pump` page open. To hide a token, add its contract to `HIDDEN_TOKENS` (separate several with commas).

## Put it online on a regular server

- Use a host that runs Node.js and has a **persistent disk**. Orders and logos live in the `data/` folder (or in Postgres, if you set `DATABASE_URL`); back it up.
- Use HTTPS. Behind a proxy (Render, Railway, Nginx), set `TRUST_PROXY=true`.
- Replace the public RPCs with your own provider. Public ones have limits and can fail when verifying payments.
- Run a single server instance.

Tests: `npm test`
