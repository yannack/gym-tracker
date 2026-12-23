# Self-Hosted Gym Tracker Sync Server

A tiny, zero-dependency Python 3 HTTPS backup receiver for [Gym Tracker](../../README.md).

## Features
- **Bearer-token auth** (`Authorization: Bearer <GYM_SYNC_TOKEN>`) verified in constant time.
- **CORS + Chrome Private Network Access (PNA)** headers (`Access-Control-Allow-Private-Network: true`) so a public HTTPS PWA can sync to your private LAN / VPN endpoint.
- **Atomic writes** to `/data/gym-tracker-state.json`.
- **Healthcheck** at `GET /health`.
- **Prometheus metrics** at `GET /metrics` (`gym_sync_last_success_timestamp_seconds`, `gym_sync_backup_logs_total`, `gym_sync_backup_bytes`, `gym_sync_requests_total`) for Grafana staleness alerts.

## Quick Start

1. Generate a strong secret token:
   ```bash
   openssl rand -hex 32
   ```
2. Create a `.env` file alongside `docker-compose.example.yaml`:
   ```env
   GYM_SYNC_TOKEN=paste-your-generated-token-here
   GYM_SYNC_CORS_ORIGIN=https://your-gym-tracker-domain.example
   ```
3. Run behind your HTTPS reverse proxy (Caddy, Nginx, Traefik, Tailscale Serve):
   ```bash
   docker compose -f docker-compose.example.yaml up -d
   ```
   > **Tip:** Expose only `/sync` and `/health` through your reverse proxy; keep `/metrics` internal for Prometheus.
4. In Gym Tracker on your phone, open **Backup & Catalog Data → Automatic HTTPS Sync**, enter `https://your-sync-host.example/sync` and your token, and tap **Save & Sync Now**.

## Running Tests
```bash
python3 -m unittest discover -s examples/sync-server -p 'test_*.py'
```
