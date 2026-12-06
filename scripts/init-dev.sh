#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
umask 077
local_dir=${1:-.local}
mkdir -p "$local_dir"
if [ ! -e "$local_dir"/master-key ]; then openssl rand -out "$local_dir"/master-key 32; fi
if [ ! -e "$local_dir"/postgres-password ]; then openssl rand -hex 32 > "$local_dir"/postgres-password; fi
if [ ! -e "$local_dir"/redis-password ]; then openssl rand -hex 32 > "$local_dir"/redis-password; fi
postgres_password=$(cat "$local_dir"/postgres-password)
redis_password=$(cat "$local_dir"/redis-password)
printf 'postgresql://keyora:%s@postgres:5432/keyora\n' "$postgres_password" > "$local_dir"/database-url
printf 'redis://:%s@redis:6379/0\n' "$redis_password" > "$local_dir"/redis-url
printf 'bind 0.0.0.0\nprotected-mode yes\nappendonly yes\nmaxmemory-policy noeviction\nrequirepass %s\n' "$redis_password" > "$local_dir"/redis.conf
if [ ! -e "$local_dir"/oidc.json ]; then printf '[]\n' > "$local_dir"/oidc.json; fi
printf 'Configuração de desenvolvimento criada em %s/.\n' "$local_dir"
