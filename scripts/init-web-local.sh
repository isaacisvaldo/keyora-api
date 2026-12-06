#!/usr/bin/env sh
set -efu
cd "$(dirname "$0")/.."
umask 077

project=keyora-oidc-dev
local_dir=.local/oidc-dev
config_dir="$local_dir/config"
username=keyora-dev
export KEYORA_WEB_ORIGIN=https://127.0.0.1:9443
export KEYORA_OIDC_PROVIDER=local-keycloak
export KEYORA_OIDC_ISSUER=https://keyora-id.localhost:9443/realms/keyora
export KEYORA_WEB_UID=$(id -u)
export KEYORA_WEB_GID=$(id -g)

compose() {
  docker compose -p "$project" -f compose.yaml -f compose.web.yaml -f compose.local-oidc.yaml --profile tls "$@"
}

case "${1:-start}" in
  stop) compose stop; exit 0 ;;
  start) ;;
  *) printf 'Uso: %s [start|stop]\n' "$0" >&2; exit 2 ;;
esac

addresses=$(./scripts/web-network.sh "$project")
set -- $addresses
export KEYORA_WEB_SUBNET=$1
export KEYORA_NGINX_IP=$2
export KEYORA_GATEWAY_IP=$3

./scripts/init-dev.sh "$local_dir"
./scripts/init-dev-tls.sh "$local_dir" keyora-id.localhost
if [ ! -d "$config_dir" ]; then
  staging=$(mktemp -d "$local_dir/.oidc-XXXXXX")
  trap 'rm -rf "$staging"' EXIT
  trap 'exit 1' HUP INT TERM
  openssl rand -hex 24 > "$staging/password"
  openssl rand -out "$staging/web-session-key" 32
  subject_hex=$(openssl rand -hex 16)
  printf '%s\n' "$subject_hex" | awk '{ printf "%s-%s-4%s-8%s-%s\n", substr($0,1,8), substr($0,9,4), substr($0,14,3), substr($0,18,3), substr($0,21,12) }' > "$staging/subject"
  password=$(cat "$staging/password")
  subject=$(cat "$staging/subject")
  cat > "$staging/keyora-realm.json" <<EOF_JSON
{
  "realm": "keyora",
  "enabled": true,
  "sslRequired": "all",
  "bruteForceProtected": true,
  "registrationAllowed": false,
  "clients": [
    {
      "clientId": "keyora-web",
      "name": "Keyora Web local",
      "protocol": "openid-connect",
      "publicClient": true,
      "enabled": true,
      "standardFlowEnabled": true,
      "directAccessGrantsEnabled": false,
      "implicitFlowEnabled": false,
      "serviceAccountsEnabled": false,
      "redirectUris": ["$KEYORA_WEB_ORIGIN/oidc/callback"],
      "attributes": { "pkce.code.challenge.method": "S256" }
    }
  ],
  "users": [
    {
      "id": "$subject",
      "username": "$username",
      "enabled": true,
      "email": "$username@example.invalid",
      "emailVerified": true,
      "firstName": "Administrador",
      "lastName": "Keyora",
      "credentials": [{ "type": "password", "value": "$password", "temporary": false }]
    }
  ]
}
EOF_JSON
  unset password
  cat > "$staging/oidc.json" <<EOF_JSON
[
  {
    "id": "$KEYORA_OIDC_PROVIDER",
    "issuer": "$KEYORA_OIDC_ISSUER",
    "clientId": "keyora-web",
    "redirectUri": "$KEYORA_WEB_ORIGIN/oidc/callback",
    "algorithms": ["RS256"]
  }
]
EOF_JSON
  # The parent directory protects the realm credentials on the host.
  # The container mounts the realm file directly as its own non-root user.
  chmod 644 "$staging/keyora-realm.json"
  mv -T -n "$staging" "$config_dir"
  if [ -d "$staging" ]; then rm -rf "$staging"; fi
  trap - EXIT HUP INT TERM
fi

for file in subject password oidc.json keyora-realm.json web-session-key; do
  if [ ! -s "$config_dir/$file" ]; then
    printf 'Configuração local incompleta. Verifique %s/%s.\n' "$config_dir" "$file" >&2
    exit 1
  fi
done

compose up -d --build
printf '%s\n' 'A aguardar a descoberta OIDC do Keycloak local…'
compose exec -T api node --input-type=module - "$KEYORA_OIDC_ISSUER" "$KEYORA_WEB_ORIGIN" <<'EOF_NODE'
import { setTimeout as pause } from "node:timers/promises";

const expectedIssuer = process.argv[2];
const webOrigin = process.argv[3];
const deadline = Date.now() + 120_000;
async function ready() {
  while (Date.now() < deadline) {
    try {
      const discovery = await fetch(expectedIssuer + "/.well-known/openid-configuration", {
        redirect: "error",
        signal: AbortSignal.timeout(3000),
      });
      if (discovery.ok) {
        const metadata = await discovery.json();
        if (metadata.issuer === expectedIssuer && metadata.code_challenge_methods_supported?.includes("S256")) {
          const login = await fetch("http://keyora-web-gateway-proxy:3090/web-api/auth/login", {
            method: "POST",
            headers: { Origin: webOrigin },
            signal: AbortSignal.timeout(10000),
          });
          if (login.ok) return;
        }
      }
    } catch { /* Services may still be starting. */ }
    await pause(1500);
  }
  throw new Error("O Keycloak local ou o início de sessão OIDC ainda não estão disponíveis.");
}
try {
  await ready();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
EOF_NODE
subject=$(cat "$config_dir/subject")
compose exec -T api node dist/scripts/bootstrap-admin.js "$KEYORA_OIDC_PROVIDER" "$subject" 'Administrador Keyora' --reuse-local
compose exec -T api node dist/scripts/dev-seed.js
printf '\nKeyora Web: %s/login\nUtilizador: %s\nPalavra-passe: cat %s/password\nCA para importar no browser: %s/tls/ca.pem\nPara parar: %s stop\n' \
  "$KEYORA_WEB_ORIGIN" "$username" "$config_dir" "$local_dir" "$0"
