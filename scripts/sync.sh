#!/usr/bin/env bash
# Copy the repo to the EC2 host (tar over ssh; no rsync dependency). Secrets (.env*, *.pem, licenses) are never copied.
# Env: EC2_HOST (ec2-user@<public-dns>), EC2_KEY
set -euo pipefail
HOST="${EC2_HOST:?set EC2_HOST=ec2-user@<public-dns>}"; KEY="${EC2_KEY:-$HOME/.ssh/id_rsa}"
cd "$(dirname "$0")/.."
COPYFILE_DISABLE=1 tar czf - --exclude=.git --exclude=node_modules --exclude='.env*' --exclude='*.pem' --exclude='*.lic' --exclude=.kx-license \
  --exclude=sam-data . | ssh -i "$KEY" "$HOST" 'mkdir -p ~/sam-aiops-kdb && tar xzf - --warning=no-unknown-keyword -C ~/sam-aiops-kdb'
echo "synced to $HOST:~/sam-aiops-kdb"
