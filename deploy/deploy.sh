#!/usr/bin/env bash
# Production deploy for NEXUS B2B. Runs ON THE SERVER.
#
# Called by the GitHub Actions "Deploy" workflow through a forced SSH command (see deploy/server-setup.sh):
#   ssh deploy@server "deploy <commit-sha>"      -> $SSH_ORIGINAL_COMMAND
# or by hand on the server:
#   deploy/deploy.sh [<commit-sha>]               (default: latest origin/main)
#
# Steps: fetch -> check out the commit on `main` -> backend deps -> DB migrations -> frontend deps + build
#        -> restart services -> health checks. If anything after the checkout fails, the code is rolled back
#        to the previous commit, rebuilt and restarted (database migrations are NOT rolled back).
# Exit codes: 0 deployed | 1 failed (code rolled back) | 2 refused before changing anything.
#
# Everything is inside main() so bash parses the whole file before running it: the checkout below
# replaces this very file.
set -Eeuo pipefail

main() {
  local app_dir="/var/www/html/Nexus-B2B"
  local branch="main"
  local services=(nexus-api nexus-worker nexus-frontend)
  local api_health="http://127.0.0.1:8000/health"
  local web_health="http://127.0.0.1:3001/"
  local log_file="${HOME}/nexus-deploy.log"

  export PATH="${HOME}/.local/bin:/usr/local/bin:/usr/bin:/bin"
  export GIT_TERMINAL_PROMPT=0

  exec > >(tee -a "$log_file") 2>&1
  log() { printf '[deploy %s] %s\n' "$(date -u +%FT%TZ)" "$*"; }
  die() { log "ERROR: $*"; exit 1; }
  # Refused before anything was changed (exit 2): the caller may simply try again later.
  refuse() { log "REFUSED (nothing changed): $*"; exit 2; }

  # Accept only "deploy <sha>" / "<sha>" / nothing - never run arbitrary commands from the SSH client.
  local request="${SSH_ORIGINAL_COMMAND:-${1:-}}"
  request="${request#deploy}"
  request="${request//[[:space:]]/}"
  if [[ -n "$request" && ! "$request" =~ ^[0-9a-f]{7,40}$ ]]; then
    refuse "invalid request; expected: deploy <commit-sha>"
  fi

  # One deploy at a time.
  exec 9>/tmp/nexus-deploy.lock
  flock -w 600 9 || refuse "another deploy is still running"

  cd "$app_dir"
  log "=== deploy requested: ${request:-latest origin/$branch} ==="

  if ! git diff --quiet || ! git diff --cached --quiet; then
    git status --short
    refuse "the server checkout has local changes to tracked files; not overwriting them"
  fi

  git fetch --prune origin "$branch"
  local target
  target="$(git rev-parse --verify "${request:-origin/$branch}^{commit}")" || die "unknown commit: $request"
  git merge-base --is-ancestor "$target" "origin/$branch" || die "$target is not on origin/$branch"

  local previous
  previous="$(git rev-parse HEAD)"
  if [[ "$previous" == "$target" && "$(git branch --show-current)" == "$branch" ]]; then
    log "already at $target; rebuilding and restarting anyway"
  fi

  build_and_restart() {
    log "backend: uv sync"
    (cd backend && uv sync --locked)
    log "backend: alembic upgrade head"
    (cd backend && uv run alembic upgrade head)
    log "frontend: npm ci"
    (cd frontend && npm ci --no-audit --no-fund)
    log "frontend: npm run build"
    (cd frontend && npm run build)
    log "restarting: ${services[*]}"
    sudo -n systemctl restart "${services[@]}"
  }

  wait_healthy() {
    local url
    for url in "$api_health" "$web_health"; do
      local ok=""
      for _ in $(seq 1 30); do
        if curl -fsS -o /dev/null -m 5 "$url"; then ok=1; break; fi
        sleep 2
      done
      [[ -n "$ok" ]] || { log "health check failed: $url"; return 1; }
      log "healthy: $url"
    done
    local svc
    for svc in "${services[@]}"; do
      systemctl is-active --quiet "$svc" || { log "service not active: $svc"; return 1; }
    done
  }

  rollback() {
    trap - ERR
    log "!!! deploy of $target failed - rolling code back to $previous"
    git checkout --force -B "$branch" "$previous"
    if build_and_restart && wait_healthy; then
      log "rolled back to $previous (database migrations, if any, were kept)"
    else
      log "ROLLBACK ALSO FAILED - manual attention needed"
    fi
    exit 1
  }
  trap rollback ERR

  log "checking out $target (was $previous)"
  git checkout -B "$branch" "$target"
  git branch --set-upstream-to="origin/$branch" "$branch" >/dev/null

  build_and_restart
  wait_healthy || false

  trap - ERR
  log "=== deployed $(git log -1 --format='%h %s') ==="
}

main "$@"
