#!/bin/sh
set -eu

cd "$(dirname "$0")/.."
if command -v codex >/dev/null 2>&1; then
  codex_bin=$(command -v codex)
else
  codex_bin=/Applications/ChatGPT.app/Contents/Resources/codex-cli/bin/codex
fi

if [ ! -x "$codex_bin" ]; then
  echo 'Open this project on a Mac with the ChatGPT desktop app or Codex CLI installed.'
  exit 1
fi

server_url='https://mcp.supabase.com/mcp?project_ref=bomeydojvcczthvyoecd&read_only=true'
echo 'Signing in to the read-only LoPro database connection. Choose the LoPro organization when prompted.'
"$codex_bin" -c "mcp_servers.lopro.url=\"$server_url\"" mcp login lopro
echo 'Open the LoPro folder in a fresh Codex session and ask it to count the rows in public.tax_rates using the lopro MCP server.'
