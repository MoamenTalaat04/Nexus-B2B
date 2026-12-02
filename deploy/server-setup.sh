#!/usr/bin/env bash
# One-time production server setup for CI/CD (idempotent; safe to re-run). Run on the server as `ubuntu`:
#   deploy/server-setup.sh
# Installs/updates the systemd units in deploy/systemd, enables the app services and starts the
# auto-publish timer that deploys every CI-approved commit on `main` (deploy/autopublish.sh).
set -Eeuo pipefail

app_dir="/var/www/html/Nexus-B2B"

echo "== systemd units"
for unit in "$app_dir"/deploy/systemd/*.service "$app_dir"/deploy/systemd/*.timer; do
  sudo install -m 644 "$unit" "/etc/systemd/system/$(basename "$unit")"
  echo "installed $(basename "$unit")"
done
sudo systemctl daemon-reload
sudo systemctl enable nexus-api nexus-worker nexus-frontend >/dev/null
sudo systemctl enable --now nexus-autopublish.timer >/dev/null
echo "auto-publish timer: $(systemctl is-active nexus-autopublish.timer)"

# Earlier setups authorized an SSH key for a GitHub Actions push-deploy; auto-publish replaced it.
old_key="${HOME}/.ssh/nexus_actions_deploy"
if [[ -f "${old_key}.pub" ]]; then
  pub="$(cut -d' ' -f1-2 "${old_key}.pub")"
  if grep -qF "$pub" "${HOME}/.ssh/authorized_keys" 2>/dev/null; then
    grep -vF "$pub" "${HOME}/.ssh/authorized_keys" > "${HOME}/.ssh/authorized_keys.tmp" || true
    install -m 600 "${HOME}/.ssh/authorized_keys.tmp" "${HOME}/.ssh/authorized_keys"
    rm -f "${HOME}/.ssh/authorized_keys.tmp"
    echo "removed the old GitHub Actions deploy key from authorized_keys"
  fi
  rm -f "$old_key" "${old_key}.pub"
fi

echo "done. Status: systemctl list-timers nexus-autopublish.timer ; logs: journalctl -u nexus-autopublish -f"
