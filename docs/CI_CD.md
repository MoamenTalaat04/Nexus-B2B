# CI/CD

```
feature/xyz ──PR──▶ develop ──PR──▶ main ──auto──▶ production server
               ▲                ▲              ▲
          "CI gate"     "CI gate" +      Deploy workflow
          must pass     "Branch policy"  (after CI passes on main)
```

## Branch rules

| Branch | Direct push | Merged by | Required checks |
| --- | --- | --- | --- |
| `main` | blocked | pull request **from `develop` only** (merge commit) | `CI gate`, `Branch policy` |
| `develop` | blocked | pull request from any work branch (squash or merge) | `CI gate` |

Force-pushes and deleting either branch are blocked too. GitHub enforces these rules with **rulesets**
(`.github/rulesets/*.json`), and the rules apply to admins as well.

## Daily workflow (on your own machine)

```bash
git switch develop && git pull
git switch -c feature/short-name          # always branch off develop
# ... work, commit ...
git push -u origin feature/short-name
```

1. Open a pull request **into `develop`**. The `CI` workflow runs, and the PR can be merged only once `CI gate` is green.
2. To release, open a pull request **from `develop` into `main`**. `CI gate` and `Branch policy` must pass. Use
   **"Create a merge commit"** so `main` and `develop` keep the same history.
3. The merge into `main` runs CI again on `main`. When it passes, the `Deploy` workflow deploys that commit to the server.

Before opening a PR, run the same checks locally: `cd backend && uv run poe check`, and `cd frontend && npm run check`.

## What the CI gate checks (`.github/workflows/ci.yml`)

- **Backend:** the `uv.lock` lockfile is up to date, ruff lint and formatting, mypy, migrations apply to an empty
  Postgres, the models have no migration missing (`alembic check`), and pytest passes with mock adapters and the mock LLM.
- **Frontend:** `npm ci` (lockfile up to date), eslint, TypeScript, vitest, and `next build`.
- **CI gate:** a single job that passes only when both jobs above passed. It is the one check the rulesets require.

## Deployment (`.github/workflows/deploy.yml` + `deploy/deploy.sh`)

GitHub Actions connects over SSH with a dedicated key. On the server, that key is locked to the single forced command
`deploy/deploy.sh`, so it can trigger a deploy and nothing else. The script:

1. refuses to run if the server checkout has edited tracked files, and takes a lock so only one deploy runs at a time;
2. fetches and checks out the exact commit that passed CI on `main`;
3. runs `uv sync --locked`, then `alembic upgrade head`, `npm ci` and `npm run build`;
4. restarts `nexus-api`, `nexus-worker` and `nexus-frontend` (systemd units in `deploy/systemd/`);
5. health-checks `:8000/health` and `:3001`. **If anything fails it rolls the code back** to the previous commit,
   then rebuilds and restarts. Database migrations are not rolled back, so keep migrations backward compatible.

Logs are in `~/nexus-deploy.log` on the server and in the Actions run.
To redeploy by hand, run the `Deploy` workflow from the Actions tab ("Run workflow" on `main`), or on the server run
`deploy/deploy.sh`.

## One-time setup

### On the server

```bash
cd /var/www/html/Nexus-B2B && deploy/server-setup.sh
```

This installs and enables the systemd units, creates the Actions deploy key (`~/.ssh/nexus_actions_deploy`),
authorizes that key for the forced command only, and prints the values for the secrets below.

### On GitHub (repo **Settings**)

1. **Environments → New environment → `production`.** Add these environment secrets:
   - `DEPLOY_HOST`: the server's public IP
   - `DEPLOY_USER`: `ubuntu`
   - `DEPLOY_SSH_KEY`: the full contents of `~/.ssh/nexus_actions_deploy`, the **private** key
   - `DEPLOY_KNOWN_HOSTS`: the output of `ssh-keyscan -t ed25519 <DEPLOY_HOST>`
   - Optional: under "Deployment branches", allow only `main`.
2. **Rules → Rulesets → New ruleset → Import a ruleset.** Import `.github/rulesets/develop.json`, then
   `.github/rulesets/main.json`. Do this after `develop` exists and each workflow has run at least once, so GitHub
   offers the check names.
3. **General → Pull Requests:** keep "Allow merge commits" enabled, because `develop → main` needs it.
4. **Deploy keys:** the server's own read key (`~/.ssh/id_ed25519`, used for `git fetch`) only needs **read** access.
   Turn off "Allow write access" for it.

To apply the rulesets with the GitHub CLI instead of the UI, run this from a machine logged in as a repo admin:

```bash
gh api -X POST repos/MoamenTalaat04/Nexus-B2B/rulesets --input .github/rulesets/develop.json
gh api -X POST repos/MoamenTalaat04/Nexus-B2B/rulesets --input .github/rulesets/main.json
```
