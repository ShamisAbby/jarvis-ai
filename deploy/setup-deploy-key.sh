#!/usr/bin/env bash
# One-time: create the SSH key GitHub Actions uses to deploy to Hostinger.
# Run on YOUR Mac from the repo folder:   bash deploy/setup-deploy-key.sh
#
#  1. creates ~/.ssh/jarvis_deploy (ed25519, no passphrase — it is only for CI)
#  2. authorises it on the Hostinger account (asks for your SSH password once)
#  3. stores the private key + host fingerprint as GitHub secrets (needs the `gh` CLI, logged in)
# The private key never leaves your Mac except into GitHub's encrypted secrets.
set -euo pipefail
HOST="${HOSTINGER_SSH_HOST:-77.37.37.66}"
PORT="${HOSTINGER_SSH_PORT:-65002}"
USER_="${HOSTINGER_SSH_USER:-u713307449}"
REPO="${GITHUB_REPO:-ShamisAbby/jarvis-ai}"
KEY="$HOME/.ssh/jarvis_deploy"

if [ ! -f "$KEY" ]; then
  ssh-keygen -t ed25519 -N '' -C "github-actions-jarvis-deploy" -f "$KEY"
fi

echo "→ Authorising the key on Hostinger ($USER_@$HOST:$PORT). Enter your SSH password if asked."
ssh-copy-id -i "$KEY.pub" -p "$PORT" "$USER_@$HOST"
ssh -i "$KEY" -p "$PORT" -o IdentitiesOnly=yes "$USER_@$HOST" 'echo "  key works on $(hostname)"'

if command -v gh >/dev/null 2>&1; then
  echo "→ Saving GitHub secrets on $REPO"
  gh secret set HOSTINGER_SSH_KEY --repo "$REPO" < "$KEY"
  ssh-keyscan -p "$PORT" "$HOST" 2>/dev/null | gh secret set HOSTINGER_KNOWN_HOSTS --repo "$REPO"
  echo "Done. Push to main (or re-run the 'Deploy to Hostinger' workflow) to deploy."
else
  echo
  echo "The GitHub CLI (gh) is not installed. Add the secret by hand:"
  echo "  GitHub → $REPO → Settings → Secrets and variables → Actions → New repository secret"
  echo "  Name: HOSTINGER_SSH_KEY    Value: the full contents of $KEY"
  echo "  (copy it with:  pbcopy < $KEY )"
fi
