# Setup in detail

The README's *Get started* is the short path; this page has the detail for the host (any Linux x86_64 or aarch64 box with SSH) and the laptop. Architecture: [architecture.md](architecture.md).

## 1. KDB-X Community Edition
1. Sign up at the KX Developer Center and open "Install KDB-X". Pick Linux and your architecture; the page shows a command with your bearer token and licence key. Keep both secret.
2. Run it on the host. To make it non-interactive add `-y` to the `install_kdb.sh` call:
   `curl -sLO --oauth2-bearer <token> <url shown> && bash install_kdb.sh -y --b64lic <key>`
3. It installs to `~/.kx` (`bin/q`, `kc.lic`). `q` is mounted read-only into the containers; no q is baked into an image.
Check the KX Community terms for your use (cloud hosting, customer demos) before sharing the host.

## 2. Docker (host)
Amazon Linux (tested):
```
sudo dnf install -y docker && sudo systemctl enable --now docker
sudo mkdir -p /usr/local/lib/docker/cli-plugins
sudo curl -sSL https://github.com/docker/compose/releases/download/v2.29.7/docker-compose-linux-x86_64 -o /usr/local/lib/docker/cli-plugins/docker-compose   # aarch64 hosts: docker-compose-linux-aarch64
sudo chmod +x /usr/local/lib/docker/cli-plugins/docker-compose
sudo docker compose version
```
On Debian/Ubuntu install `docker.io` and `docker-compose-v2` instead (not tested here). The scripts use `sudo docker`, so no group changes are needed.

The host may also run other workloads. This stack uses the Docker network `kdb-net` and host ports 9090 and 3100 (Prometheus, Loki) and 9201-9203 (MCP servers), all bound to 127.0.0.1. Nothing needs to be opened in the firewall or security group beyond SSH.

## 3. Bring up the host side
```
cp infra/.env.example infra/.env          # set KX_HOME
export EC2_HOST=ec2-user@<public-dns> EC2_KEY=~/.ssh/<key>.pem
scripts/sync.sh                           # copies the repo (never .env files, keys or licences)
scp -i $EC2_KEY infra/.env $EC2_HOST:sam-aiops-kdb/infra/.env
ssh -i $EC2_KEY $EC2_HOST 'cd ~/sam-aiops-kdb/infra && ./scripts/up.sh'
```
`up.sh` is idempotent and also recovers the stack after an EC2 stop/start (the public DNS changes then: update `EC2_HOST`).

## 4. Laptop side (SAM Desktop + ticket portal)
SAM runs as the **SAM Desktop app** (http://127.0.0.1:8800). Download it from https://solace.com/products/agent-mesh/download/, install it, configure an LLM in its onboarding, start it and wait about a minute. It reuses the Desktop's existing `general` and `planning` models, so this repo ships none.
```
scripts/tunnel.sh                          # MCPs on localhost:19301-19303, Prometheus on :19390
cp infra/.env.local.example infra/.env.local
cp ticket-portal/.env.example ticket-portal/.env     # fill the passwords
cp configs/secrets/.env.example configs/secrets/.env # AIOPS_TICKETING_SAM_BROKER_PASSWORD = SAM_ENTRYPOINT_PASSWORD above
scripts/local-up.sh                        # local Solace broker (VPN kdb-portal) + ticket portal -> http://localhost:47180
scripts/sam-apply.sh plan                  # review: should show only creates for kdb_* resources
scripts/sam-apply.sh apply                 # never prunes
scripts/sam-apply.sh prune                 # optional: make this Desktop show ONLY the kdb demo (backs up first, asks to confirm)
```
The apply adds `kdb_*` agents, connectors `kdb_ops_mcp`/`prometheus`/`loki`, `kdb-*` skills, the entrypoint `kdb_ticketing_events` and prompts `kdb-demo-*`. Read the plan before applying if your Desktop already hosts other demos: connector names `prometheus` and `loki` must not already exist there.

Ports used on the laptop: 8088 (broker SEMP), 8018 (broker WebSocket), 55574 (broker SMF), 47180 (portal), 19301-19303 and 19390 (tunnel).
