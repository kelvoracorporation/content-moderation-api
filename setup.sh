#!/usr/bin/env bash
# ============================================================
# KelvoraScan — Linux/Mac setup/deploy script (token-based, no
# browser login). THIS is the one to use in a cloud VM, GitHub
# Codespaces, GitLab Web IDE/Workspaces, or any headless shell —
# setup.bat (Windows) won't run there.
# ============================================================
set -e

if [ -n "$1" ]; then
    export CLOUDFLARE_API_TOKEN="$1"
else
    read -r -s -p "Paste your Cloudflare API token: " CLOUDFLARE_API_TOKEN
    echo
    export CLOUDFLARE_API_TOKEN
fi

if [ -z "$CLOUDFLARE_API_TOKEN" ]; then
    echo "No token provided. Get one at: dash.cloudflare.com -> My Profile -> API Tokens"
    exit 1
fi

if ! command -v npm >/dev/null 2>&1; then
    echo "npm not found. Install Node.js first (e.g. 'sudo apt install nodejs npm' or nvm)."
    exit 1
fi

echo "Installing Wrangler (Cloudflare CLI)..."
npm install -g wrangler

echo
echo "Deploying with token auth (no browser will open)..."
wrangler deploy

echo
echo "Done. If this was the first deploy, your URL is shown above"
echo "as something like: https://kelvorascan.<your-subdomain>.workers.dev"
