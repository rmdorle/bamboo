# Bamboo — Deployment Guide

Single-VPS deployment using Docker Compose + Caddy on a DigitalOcean droplet
(or any Ubuntu/Debian VPS with at least 1 GB RAM and 20 GB disk).

---

## Prerequisites

- **VPS**: Ubuntu 22.04+, 1 GB RAM minimum (2 GB recommended), 20 GB disk
- **Domain**: A DNS A record pointing your domain at the VPS IP address
  (Caddy needs this to obtain a Let's Encrypt certificate)
- **Docker**: installed on the VPS (see step 1 below)
- **GitHub access**: push access to the repository for CI/CD tagging

---

## First-time VPS setup

### 1. Install Docker

```bash
curl -fsSL https://get.docker.com | sh
sudo usermod -aG docker $USER   # add your user to the docker group
newgrp docker                   # apply without logout
```

### 2. Clone the repository

```bash
sudo mkdir -p /opt/bamboo
sudo chown $USER:$USER /opt/bamboo
git clone https://github.com/YOUR_ORG/bamboo.git /opt/bamboo
cd /opt/bamboo
```

### 3. Create and populate `.env`

```bash
cp .env.example .env
nano .env   # fill in all required values (see .env.example for docs)
```

**Required before first start:**

| Variable | What to set |
|---|---|
| `POSTGRES_PASSWORD` | Random string — `openssl rand -base64 24` |
| `JWT_SECRET` | Random string — `openssl rand -base64 48` |
| `MTN_WEBHOOK_SECRET` | Random hex — `openssl rand -hex 32` |
| `ORANGE_WEBHOOK_TOKEN` | Random hex — `openssl rand -hex 32` |
| `CORS_ORIGIN` | Your domain, e.g. `https://bamboo.example.com` |
| `APP_PUBLIC_URL` | Your domain, e.g. `https://bamboo.example.com` |

### 4. Update the domain in Caddyfile

```bash
nano Caddyfile
# Replace bamboo.example.com with your actual domain
```

### 5. Start all services

```bash
docker compose up -d
```

This will:
- Pull Postgres, Redis, Caddy images
- Build the API image from source
- Run `prisma migrate deploy` automatically before the API starts
- Obtain a TLS certificate via Let's Encrypt (requires DNS to be pointed)

### 6. Verify everything is running

```bash
docker compose ps          # all services should show "healthy" or "running"
docker compose logs api    # check API startup logs
curl https://your-domain.com/api/v1/health
# → {"status":"ok","dbConnected":true,"timestamp":"..."}
```

---

## Deploying a new version

### Via CI/CD (recommended)

```bash
# On your local machine — tag and push to trigger the deploy workflow
git tag v1.2.3
git push origin v1.2.3
```

GitHub Actions will:
1. Build and push the image to `ghcr.io/YOUR_ORG/bamboo/api:v1.2.3`
2. Print the deploy command in the workflow summary

Then on the VPS:

```bash
cd /opt/bamboo
docker compose pull        # pull the new image
docker compose up -d       # restart with new image (zero-downtime for Caddy/db/redis)
```

### Manual build on VPS

```bash
cd /opt/bamboo
git pull
docker compose build api
docker compose up -d api
```

---

## Running database migrations

Migrations run **automatically** every time the API container starts (via `entrypoint.sh`).

To run manually (e.g. after a rollback):

```bash
docker compose exec api npx prisma migrate deploy
```

To check migration status:

```bash
docker compose exec api npx prisma migrate status
```

---

## Rollback procedure

```bash
# Find the previous image tag in GHCR or from CI logs
PREVIOUS_TAG=v1.2.2

# Pull and redeploy the previous image
docker compose pull ghcr.io/YOUR_ORG/bamboo/api:$PREVIOUS_TAG
# Edit docker-compose.yml to pin the image, or:
IMAGE=ghcr.io/YOUR_ORG/bamboo/api:$PREVIOUS_TAG docker compose up -d api
```

If the rollback involves a schema change, restore from backup first (see below).

---

## Backup before a risky migration

Always back up before applying migrations that add constraints, drop columns,
or modify data:

```bash
cd /opt/bamboo

# 1. Take a backup
./scripts/backup-db.sh

# 2. Verify the backup was created
ls -lh backups/

# 3. Deploy the new version (migrations run automatically)
docker compose pull && docker compose up -d

# 4. If something goes wrong, restore and roll back
./scripts/restore-db.sh backups/bamboo_YYYYMMDD_HHMMSS.sql.gz
docker compose up -d api   # restart with previous image
```

---

## Restoring from a backup

```bash
./scripts/restore-db.sh backups/bamboo_20260101_020000.sql.gz
# Follow the confirmation prompt
```

After restoring, run `prisma migrate deploy` to ensure the schema is current.

---

## Scheduling automatic backups

Add a cron job on the VPS:

```bash
crontab -e
```

```
# Daily backup at 02:00, keep logs
0 2 * * * /opt/bamboo/scripts/backup-db.sh >> /var/log/bamboo-backup.log 2>&1

# Purge backups older than 30 days
0 3 * * * find /opt/bamboo/backups -name "*.sql.gz" -mtime +30 -delete
```

To upload backups to DigitalOcean Spaces or S3, uncomment the upload block in
`scripts/backup-db.sh` and set `BACKUP_BUCKET`.

---

## Useful commands

```bash
# View logs
docker compose logs -f api
docker compose logs -f db
docker compose logs -f caddy

# Restart a single service
docker compose restart api

# Open a Prisma Studio session (only with port exposed in override file)
docker compose exec api npx prisma studio

# Connect to the database directly
docker compose exec db psql -U bamboo bamboo

# Check Redis
docker compose exec redis redis-cli ping

# Rebuild and restart the API only
docker compose build api && docker compose up -d api

# Reload Caddy config without restarting
docker compose exec caddy caddy reload --config /etc/caddy/Caddyfile
```

---

## Troubleshooting

**API container exits immediately**
```bash
docker compose logs api
# Look for migration errors or missing env vars
```

**`curl /health` returns connection refused**
```bash
docker compose ps     # is api running?
docker compose logs api --tail 50
```

**Caddy shows certificate error / HTTP instead of HTTPS**
- Ensure the domain DNS A record points to this server's IP
- Caddy needs ports 80 + 443 reachable from the internet
- Check `docker compose logs caddy` for ACME challenge errors

**`pg_isready` failing / db unhealthy**
```bash
docker compose logs db
# Usually a bad POSTGRES_PASSWORD or volume permission issue
docker compose down -v   # WARNING: destroys data — only on fresh install
docker compose up -d
```

**pnpm workspace errors during Docker build**
- Build context must be the repo root (`.`), not `apps/api/`
- Verify: `docker build -f apps/api/Dockerfile .` from repo root

**Out of disk space**
```bash
docker system prune -f          # remove stopped containers + dangling images
docker image prune -a -f        # remove ALL unused images (careful on prod)
```
