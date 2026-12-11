#!/bin/sh
set -eu

cd "$(dirname "$0")/.."

# Keep the resolved CLI version exact in both package files.
cli_version=$(node -p "require('./package.json').devDependencies.supabase")
npm_config_save_exact=true npm install "supabase@$cli_version" --save-dev
npx --no-install supabase --version

if [ ! -f supabase/config.toml ] && [ ! -f supabase/config.jsonc ] && [ ! -f supabase/config.json ]; then
  npx supabase init
fi

npx plugins add supabase-community/supabase-plugin
