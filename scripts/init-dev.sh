#!/usr/bin/env sh
set -eu
cd "$(dirname "$0")/.."
umask 077
mkdir -p .local
if [ ! -e .local/master-key ]; then openssl rand -out .local/master-key 32; fi
if [ ! -e .local/postgres-password ]; then openssl rand -hex 32 > .local/postgres-password; fi
if [ ! -e .local/redis-password ]; then openssl rand -hex 32 > .local/redis-password; fi
postgres_password=$(cat .local/postgres-password)
redis_password=$(cat .local/redis-password)
printf 'postgresql://keyora:%s@postgres:5432/keyora\n' "$postgres_password" > .local/database-url
printf 'redis://:%s@redis:6379/0\n' "$redis_password" > .local/redis-url
printf 'bind 0.0.0.0\nprotected-mode yes\nappendonly yes\nmaxmemory-policy noeviction\nrequirepass %s\n' "$redis_password" > .local/redis.conf
if [ ! -e .local/oidc.json ]; then printf '[]\n' > .local/oidc.json; fi
printf 'Configuração de desenvolvimento criada em .local/.\n'
