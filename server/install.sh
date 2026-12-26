#!/usr/bin/env bash
# Installs or updates Pumdex on a fresh Ubuntu 24.04 server. Run as root. Safe to run again: settings and orders are kept.
set -euo pipefail
SRC="$(cd "$(dirname "$0")/.." && pwd)"
APP=/opt/pumdex; DATA=/var/lib/pumdex; CONF=/etc/pumdex.env; NODE=/opt/node24
say() { printf '\n\033[1;33m%s\033[0m\n' "$*"; }
fail() { printf '\n\033[1;31m%s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || fail "Run this as root."
. /etc/os-release
[ "$ID" = ubuntu ] && [ "${VERSION_ID%%.*}" -ge 24 ] || fail "This installer needs Ubuntu 24.04 or newer. This server runs $PRETTY_NAME."

setting() { [ -f "$CONF" ] && sed -n "s/^$1=//p" "$CONF" | tail -1 || true; }
ask() { # name, question, pattern, error
  local cur v; cur="$(setting "$1")"
  while true; do
    read -rp "$2${cur:+ [Enter keeps $cur]}: " v </dev/tty || fail "No answer received."
    v="$(printf %s "${v:-$cur}" | tr -d '[:space:]')"
    [[ "$v" =~ $3 ]] && break
    echo "  $4"
  done
  printf -v "$1" %s "$v"
}

say "Settings"
IP="$(ip -4 route get 1.1.1.1 | sed -n 's/.* src \([0-9.]*\).*/\1/p')"
echo "Your domain must already point (A records for the domain and for www) to $IP. No domain yet? Press Enter to use a temporary address."
[ -n "$(setting DOMAIN)" ] || { mkdir -p "$(dirname "$CONF")"; touch "$CONF"; chmod 600 "$CONF"; echo "DOMAIN=${IP//./-}.sslip.io" >> "$CONF"; }
ask DOMAIN "Domain, like pumdex.com" '^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}$' "Type only the domain, in lower case, without https://"
echo "Wallets: PUBLIC address only. Never type a private key or recovery phrase. Leave one empty if you don't use it."
ask WALLET_SOLANA "Solana wallet" '^([1-9A-HJ-NP-Za-km-z]{32,44})?$' "That is not a Solana public address."
ask WALLET_EVM "0x wallet for ETH and BNB" '^(0x[0-9a-fA-F]{40})?$' "That is not a 0x public address."
[ -n "$(setting PRICE_USD)" ] || echo "PRICE_USD=0.50" >> "$CONF"
ask PRICE_USD "Profile price in US dollars" '^[0-9]+(\.[0-9]+)?$' "Type a number, like 0.50."
[ -n "$(setting UPDATE_PRICE_USD)" ] || echo "UPDATE_PRICE_USD=0.50" >> "$CONF"
ask UPDATE_PRICE_USD "Price to update a published profile" '^[0-9]+(\.[0-9]+)?$' "Type a number, like 0.50."
echo "CoinGecko: a free key from coingecko.com/api avoids the 'data source limit' message."
ask COINGECKO_API_KEY "CoinGecko API key (Enter for none)" '^[A-Za-z0-9_-]*$' "That does not look like a key."
COINGECKO_PLAN=keyless
if [ -n "$COINGECKO_API_KEY" ]; then
  [ -n "$(setting COINGECKO_PLAN)" ] && [ "$(setting COINGECKO_PLAN)" != keyless ] || sed -i '/^COINGECKO_PLAN=/d;$a COINGECKO_PLAN=demo' "$CONF"
  ask COINGECKO_PLAN "Key type: demo (free) or pro (paid)" '^(demo|pro)$' "Type demo or pro."
fi
ADMIN_PASSWORD="$(setting ADMIN_PASSWORD)"; NEWPASS=
[ -n "$ADMIN_PASSWORD" ] || { ADMIN_PASSWORD="$(head -c 200 /dev/urandom | base64 | tr -dc 'A-HJ-NP-Za-km-z2-9' | head -c 24)"; NEWPASS=1; }

KEEP="$(grep -vE '^(DOMAIN|WALLET_SOLANA|WALLET_EVM|PRICE_USD|UPDATE_PRICE_USD|COINGECKO_API_KEY|COINGECKO_PLAN|ADMIN_PASSWORD|PORT|HOST|TRUST_PROXY|DATA_DIR|PUMDEX_NO_ENV_FILE)=' "$CONF" || true)"
cat > "$CONF.new" <<EOF
DOMAIN=$DOMAIN
WALLET_SOLANA=$WALLET_SOLANA
WALLET_EVM=$WALLET_EVM
PRICE_USD=$PRICE_USD
UPDATE_PRICE_USD=$UPDATE_PRICE_USD
COINGECKO_PLAN=$COINGECKO_PLAN
COINGECKO_API_KEY=$COINGECKO_API_KEY
ADMIN_PASSWORD=$ADMIN_PASSWORD
PORT=3000
HOST=127.0.0.1
TRUST_PROXY=true
DATA_DIR=$DATA
PUMDEX_NO_ENV_FILE=1
$KEEP
EOF
chmod 600 "$CONF.new"; mv "$CONF.new" "$CONF"

say "Installing system packages (a few minutes)"
export DEBIAN_FRONTEND=noninteractive
apt-get update -qq
apt-get install -y -qq caddy ufw curl xz-utils unattended-upgrades >/dev/null
if [ "$(free -m | awk '/Mem:/{print $2}')" -lt 1800 ] && ! swapon --show | grep -q .; then
  fallocate -l 1G /swapfile && chmod 600 /swapfile && mkswap /swapfile >/dev/null && swapon /swapfile && echo '/swapfile none swap sw 0 0' >> /etc/fstab || echo "  Skipped swap."
fi

if [ ! -x "$NODE/bin/node" ]; then
  say "Installing Node.js 24"
  case "$(uname -m)" in x86_64) A=x64;; aarch64) A=arm64;; *) fail "Unsupported processor.";; esac
  T="$(mktemp -d)"; U=https://nodejs.org/dist/latest-v24.x
  curl -fsSL "$U/SHASUMS256.txt" -o "$T/sums"
  F="$(awk '{print $2}' "$T/sums" | grep "linux-$A.tar.xz$")"
  curl -fsSL "$U/$F" -o "$T/$F"
  (cd "$T" && grep " $F$" sums | sha256sum -c --quiet) || fail "The Node.js download is corrupted. Run the installer again."
  mkdir -p "$NODE"; tar -xJf "$T/$F" -C "$NODE" --strip-components=1; rm -rf "$T"
fi

say "Installing Pumdex"
id pumdex &>/dev/null || useradd --system --home-dir "$DATA" --shell /usr/sbin/nologin pumdex
install -d -o pumdex -g pumdex -m 750 "$DATA"
rm -rf "$APP.new"; mkdir -p "$APP.new"
cp -r "$SRC"/{lib,public,local.js,package.json,README.md,server} "$APP.new"/
chown -R root:root "$APP.new"; chmod -R a+rX,go-w "$APP.new"
rm -rf "$APP.old"; [ -d "$APP" ] && mv "$APP" "$APP.old"; mv "$APP.new" "$APP"

cat > /etc/systemd/system/pumdex.service <<EOF
[Unit]
Description=Pumdex
After=network-online.target
Wants=network-online.target
StartLimitIntervalSec=0
[Service]
User=pumdex
EnvironmentFile=$CONF
WorkingDirectory=$APP
ExecStart=$NODE/bin/node --disable-warning=ExperimentalWarning local.js
Restart=always
RestartSec=3
LimitNOFILE=65536
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true
PrivateDevices=true
ReadWritePaths=$DATA
[Install]
WantedBy=multi-user.target
EOF
cat > /etc/caddy/Caddyfile <<EOF
$DOMAIN {
	@pages not path /api/stream
	encode @pages gzip
	header Strict-Transport-Security max-age=31536000
	reverse_proxy 127.0.0.1:3000 {
		flush_interval -1
	}
}
EOF
# A plain domain also answers at www.
if [ "$(printf %s "$DOMAIN" | tr -dc . | wc -c)" = 1 ]; then
  printf 'www.%s {\n\tredir https://%s{uri} permanent\n}\n' "$DOMAIN" "$DOMAIN" >> /etc/caddy/Caddyfile
fi
cat > /etc/cron.daily/pumdex-backup <<EOF
#!/bin/sh
# Keeps 14 daily copies of the orders. Copy them off this server now and then.
umask 077; mkdir -p /var/backups/pumdex
F=/var/backups/pumdex/\$(date +%F).db; rm -f "\$F"
$NODE/bin/node --disable-warning=ExperimentalWarning -e "new (require('node:sqlite').DatabaseSync)('$DATA/pumdex.db').exec(\"VACUUM INTO '\$F'\")"
find /var/backups/pumdex -name '*.db' -mtime +14 -delete
EOF
chmod 755 /etc/cron.daily/pumdex-backup

ufw allow OpenSSH >/dev/null 2>&1 || ufw allow 22/tcp >/dev/null
ufw allow 80/tcp >/dev/null; ufw allow 443/tcp >/dev/null; ufw --force enable >/dev/null
systemctl daemon-reload; systemctl enable --quiet pumdex caddy
systemctl restart pumdex; systemctl restart caddy

say "Checking"
for _ in $(seq 20); do curl -fs http://127.0.0.1:3000/api/config >/dev/null && UP=1 && break; sleep 1; done
[ -n "${UP:-}" ] || { journalctl -u pumdex -n 30 --no-pager || true; fail "Pumdex did not start. Send the lines above to whoever helps you (they have no passwords)."; }
for _ in $(seq 45); do curl -fs --max-time 5 "https://$DOMAIN/api/config" >/dev/null && WEB=1 && break; sleep 2; done

say "Pumdex is running"
if [ -n "${WEB:-}" ]; then echo "Site:   https://$DOMAIN"; else echo "The site runs, but https://$DOMAIN does not answer yet. Check that the domain's A record points to $IP and wait: it fixes itself."; fi
echo "Admin:  https://$DOMAIN/admin"
[ -z "$NEWPASS" ] || printf 'Admin password (save it now, do not share it): \033[1m%s\033[0m\n' "$ADMIN_PASSWORD"
[ -n "$WALLET_SOLANA$WALLET_EVM" ] || echo "No wallet yet: Pay DEX stays closed. Run this installer again to add one."
echo "Settings file: $CONF"
