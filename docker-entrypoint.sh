#!/bin/sh
set -eu

mkdir -p /app/data/users /app/data/history /app/data/locks /app/data/archive

if [ ! -f /app/data/recipes.json ] && [ -f /app/defaults/recipes.json ]; then
    cp /app/defaults/recipes.json /app/data/recipes.json
fi

exec "$@"
