SHELL := /bin/sh
.DEFAULT_GOAL := help

.PHONY: help install dev online build pwa-check check \
	docker-config docker-build docker-up docker-down docker-restart docker-logs docker-ps \
	tunnel-up tunnel-down tunnel-restart tunnel-logs \
	admin-list admin-reset

COMPOSE := docker compose

help: ## Tampilkan daftar perintah
	@awk 'BEGIN {FS = ":.*?## "} /^[a-zA-Z0-9_-]+:.*?## / {printf "  \033[36m%-16s\033[0m %s\n", $$1, $$2}' $(MAKEFILE_LIST)

install: ## Install dependensi root dan web
	npm ci && npm --prefix web ci

dev: ## Jalankan web server lokal (mode offline)
	npm run web

online: ## Jalankan web server lokal (mode online / Bridge)
	npm run web:online

build: ## Build bundle produksi web/dist
	npm run web:build

pwa-check: ## Validasi manifest.webmanifest dan sw.js
	node -e "JSON.parse(require('node:fs').readFileSync('web/public/manifest.webmanifest','utf8')); console.log('manifest:valid')"
	node --check web/public/sw.js

check: build pwa-check ## Build dan cek PWA

docker-config: ## Validasi syntax compose.yaml
	$(COMPOSE) config --quiet && echo "compose:valid"

docker-build: ## Build image Docker tanpa menyalakan container
	$(COMPOSE) build

docker-up: ## Build dan jalankan stack Docker (nginx + web)
	$(COMPOSE) up -d --build --remove-orphans

docker-down: ## Hentikan dan hapus container stack Docker
	$(COMPOSE) down

docker-restart: ## Recreate stack web dan nginx bersama
	$(COMPOSE) up -d --force-recreate

docker-logs: ## Lihat log container web secara live
	$(COMPOSE) logs -f web

docker-ps: ## Cek status container Docker
	$(COMPOSE) ps

tunnel-up: ## Jalankan stack Docker lengkap dengan Cloudflare Tunnel
	$(COMPOSE) --profile tunnel up -d --build --remove-orphans

tunnel-down: ## Hentikan stack Docker termasuk Cloudflare Tunnel
	$(COMPOSE) --profile tunnel down

tunnel-restart: ## Recreate seluruh stack termasuk Cloudflare Tunnel
	$(COMPOSE) --profile tunnel up -d --force-recreate

tunnel-logs: ## Lihat log cloudflared secara live
	$(COMPOSE) --profile tunnel logs -f cloudflared

admin-list: ## Daftar akun admin (di dalam container)
	$(COMPOSE) exec web npm run admin:reset -- --list

admin-reset: ## Reset sandi admin dengan password acak baru (di dalam container)
	$(COMPOSE) exec web npm run admin:reset -- --generate
