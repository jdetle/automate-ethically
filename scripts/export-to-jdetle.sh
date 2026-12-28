#!/usr/bin/env bash
# Builds the site for jdetle.com/automate-ethically and copies the pages into a
# rust-blog checkout, which serves them (apps/automate-ethically).
#
#   scripts/export-to-jdetle.sh ~/path/to/rust-blog
#
# The four API routes are not copied. rust-blog has its own versions under
# app/automate-ethically/api.
set -euo pipefail
cd "$(dirname "$0")/.."
BLOG="${1:?usage: scripts/export-to-jdetle.sh <rust-blog checkout>}"
[ -f "$BLOG/proxy.ts" ] || { echo "$BLOG is not a rust-blog checkout" >&2; exit 1; }

export SITE_ORIGIN=https://jdetle.com SITE_BASE=/automate-ethically
# jdetle.com's Turnstile widget. The key is public; the page carries it.
export PUBLIC_TURNSTILE_SITE_KEY="${PUBLIC_TURNSTILE_SITE_KEY:-0x4AAAAAAC_y5h9W44gaxQtB}"
bun run build

DEST="$BLOG/apps/automate-ethically/public"
mkdir -p "$DEST"
rsync -a --delete dist/client/ "$DEST/"
echo "exported to $DEST"
