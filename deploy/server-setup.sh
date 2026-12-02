#!/usr/bin/env bash
# One-time production server setup for CI/CD (idempotent; safe to re-run). Run on the server as `ubuntu`:
#   deploy/server-setup.sh
# 1. Installs/updates the systemd units in deploy/systemd and enables them.
# 2. Creates the SSH key GitHub Actions uses to trigger deploys, locked to the forced command deploy/deploy.sh.
# 3. Prints the values to store as GitHub "production" environment secrets.
set -Eeuo pipefail

app_dir="/var/www/html/Nexus-B2B"
key="${HOME}/.ssh/nexus_actions_deploy"

echo "== systemd units"
for unit in "$app_dir"/deploy/systemd/*.service; do
  sudo install -m 644 "$unit" "/etc/systemd/system/$(basename "$unit")"
  echo "installed $(basename "$unit")"
done
sudo systemctl daemon-reload
sudo systemctl enable nexus-api nexus-worker nexus-frontend >/dev/null

echo "== deploy key"
install -m 700 -d "${HOME}/.ssh"
if [[ ! -f "$key" ]]; then
  ssh-keygen -t ed25519 -N "" -C "github-actions-deploy@nexus" -f "$key" -q
  echo "created $key"
fi
touch "${HOME}/.ssh/authorized_keys"
chmod 600 "${HOME}/.ssh/authorized_keys"
pub="$(cat "${key}.pub")"
if ! grep -qF "$pub" "${HOME}/.ssh/authorized_keys"; then
  echo "command=\"${app_dir}/deploy/deploy.sh\",restrict ${pub}" >> "${HOME}/.ssh/authorized_keys"
  echo "authorized the deploy key (forced command: deploy/deploy.sh)"
fi

cat <<INFO

== GitHub secrets (repo Settings -> Environments -> production -> Environment secrets)
DEPLOY_HOST        = $(curl -fsS -m 5 https://api.ipify.org 2>/dev/null || echo '<server public IP>')
DEPLOY_USER        = $(whoami)
DEPLOY_KNOWN_HOSTS = output of:  ssh-keyscan -t ed25519 <DEPLOY_HOST>   (run from your own machine)
DEPLOY_SSH_KEY     = the whole private key:  cat ${key}
INFO
