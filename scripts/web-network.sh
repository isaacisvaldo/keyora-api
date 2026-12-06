#!/usr/bin/env sh
set -efu
cd "$(dirname "$0")/.."

project=${1:-}
if [ -z "$project" ]; then
  compose_config=$(docker compose -f compose.yaml config)
  project=$(printf '%s\n' "$compose_config" | sed -n 's/^name: //p')
fi
if [ -z "$project" ]; then
  printf '%s\n' 'Não foi possível obter o nome do projecto Docker Compose.' >&2
  exit 1
fi

ids=$(docker network ls --quiet --no-trunc)
set -- $ids
listing=
if [ "$#" -gt 0 ]; then
  listing=$(docker network inspect --format '{{index .Labels "com.docker.compose.project"}}|{{index .Labels "com.docker.compose.network"}}{{range .IPAM.Config}}|{{.Subnet}}{{end}}' "$@")
fi

if ! addresses=$(printf '%s\n' "$listing" | awk -v "project=$project" -f scripts/web-network.awk); then
  printf '%s\n' 'Não há uma faixa Docker livre. Configure KEYORA_WEB_SUBNET, KEYORA_NGINX_IP e KEYORA_GATEWAY_IP com endereços da instalação.' >&2
  exit 1
fi
printf '%s\n' "$addresses"
