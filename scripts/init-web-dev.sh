#!/usr/bin/env sh
set -efu
cd "$(dirname "$0")/.."
# Honour explicit addresses set together by the operator.
if [ -n "${KEYORA_WEB_SUBNET:-}${KEYORA_NGINX_IP:-}${KEYORA_GATEWAY_IP:-}" ]; then
  if [ -z "${KEYORA_WEB_SUBNET:-}" ] || [ -z "${KEYORA_NGINX_IP:-}" ] || [ -z "${KEYORA_GATEWAY_IP:-}" ]; then
    printf '%s\n' 'Configure KEYORA_WEB_SUBNET, KEYORA_NGINX_IP e KEYORA_GATEWAY_IP em conjunto.' >&2
    exit 1
  fi
else
  addresses=$(./scripts/web-network.sh)
  set -- $addresses
  KEYORA_WEB_SUBNET=$1
  KEYORA_NGINX_IP=$2
  KEYORA_GATEWAY_IP=$3
fi
export KEYORA_WEB_SUBNET KEYORA_NGINX_IP KEYORA_GATEWAY_IP
printf 'Rede de proxies da Keyora: %s\n' "$KEYORA_WEB_SUBNET"

umask 077
./scripts/init-dev.sh
./scripts/init-dev-tls.sh
if [ ! -e .local/web-session-key ]; then
  staging=$(mktemp .local/.web-session-key-XXXXXX)
  trap 'rm -f "$staging"' EXIT
  trap 'exit 1' HUP INT TERM
  openssl rand -out "$staging" 32
  ln "$staging" .local/web-session-key || test -f .local/web-session-key
  rm -f "$staging"
  trap - EXIT HUP INT TERM
fi
export KEYORA_WEB_UID=$(id -u)
export KEYORA_WEB_GID=$(id -g)
exec docker compose -f compose.yaml -f compose.web.yaml --profile tls up -d --build
