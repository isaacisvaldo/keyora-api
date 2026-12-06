#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
umask 077

local_dir=${1:-.local}
hosts=DNS:localhost,IP:127.0.0.1,IP:::1
ca_name='Keyora Local Development CA'
if [ "${2:-}" = keyora-id.localhost ]; then
  hosts="$hosts,DNS:keyora-id.localhost"
  ca_name='Keyora OIDC Development CA'
fi
mkdir -p "$local_dir"
tls="$local_dir/tls"

verify_certificate() {
  openssl verify -CAfile "$1/ca.pem" -verify_ip 127.0.0.1 "$1/fullchain.pem"
  if [ "${2:-}" = keyora-id.localhost ]; then
    openssl verify -CAfile "$1/ca.pem" -verify_hostname "$2" "$1/fullchain.pem"
  fi
}
if [ -d "$tls" ]; then
  if [ -f "$tls/ca.pem" ] && [ -f "$tls/fullchain.pem" ] && [ -f "$tls/privkey.pem" ]; then
    verify_certificate "$tls" "${2:-}"
    exit 0
  fi
  printf '%s\n' 'O directório TLS já existe. Verifique o certificado e a respectiva CA.' >&2
  exit 1
fi

staging=$(mktemp -d "$local_dir/.tls-XXXXXX")
trap 'rm -rf "$staging"' EXIT
trap 'exit 1' HUP INT TERM
mkdir "$staging/certs"

openssl req -x509 -newkey rsa:2048 -nodes -sha256 -days 90 \
  -subj "/CN=$ca_name" \
  -addext 'basicConstraints=critical,CA:TRUE,pathlen:0' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' \
  -keyout "$staging/ca.key" -out "$staging/certs/ca.pem" 2>"$staging/openssl.log" || {
    printf '%s\n' 'Falhou a geração da CA local com OpenSSL.' >&2
    exit 1
  }
openssl req -new -newkey rsa:2048 -nodes -sha256 -subj '/CN=localhost' \
  -keyout "$staging/certs/privkey.pem" -out "$staging/local.csr" 2>"$staging/openssl.log" || {
    printf '%s\n' 'Falhou a geração da chave TLS local com OpenSSL.' >&2
    exit 1
  }
cat > "$staging/server.cnf" <<EOF
basicConstraints=critical,CA:FALSE
keyUsage=critical,digitalSignature,keyEncipherment
extendedKeyUsage=serverAuth
subjectAltName=$hosts
EOF
openssl x509 -req -in "$staging/local.csr" -CA "$staging/certs/ca.pem" \
  -CAkey "$staging/ca.key" -CAcreateserial -CAserial "$staging/ca.srl" \
  -extfile "$staging/server.cnf" -days 90 -sha256 -out "$staging/certs/fullchain.pem"
verify_certificate "$staging/certs" "${2:-}"
chmod 644 "$staging/certs/ca.pem"
mv -T -n "$staging/certs" "$tls"
if [ -d "$staging/certs" ]; then
  printf '%s\n' 'O directório TLS foi criado por outra operação.' >&2
  exit 1
fi
printf 'Certificado HTTPS de desenvolvimento criado em %s/.\n' "$tls"
