#!/bin/bash

set -e

if [ -z "$TLDR_SERVICE_ROOT" ]; then
  echo "ERROR: TLDR_SERVICE_ROOT environment variable is not set."
  exit 1
fi

echo "Deploying to: $TLDR_SERVICE_ROOT"

if [ ! -d "dist" ]; then
  echo "ERROR: dist/ not found. Run npm run build first."
  exit 1
fi

mkdir -p "$TLDR_SERVICE_ROOT"
mkdir -p "$TLDR_SERVICE_ROOT/dist"
mkdir -p "$TLDR_SERVICE_ROOT/public"
mkdir -p "$TLDR_SERVICE_ROOT/data"
mkdir -p "$TLDR_SERVICE_ROOT/data/papers"
mkdir -p "$TLDR_SERVICE_ROOT/logs"

cp -r dist/* "$TLDR_SERVICE_ROOT/dist/"
cp -r public/* "$TLDR_SERVICE_ROOT/public/"

if [ -f package.json ]; then
  cp package.json "$TLDR_SERVICE_ROOT/"
fi
if [ -f package-lock.json ]; then
  cp package-lock.json "$TLDR_SERVICE_ROOT/"
fi

if [ -f package-lock.json ]; then
  deps_hash=$(sha256sum package-lock.json | awk '{print $1}')
  deps_hash_file="$TLDR_SERVICE_ROOT/.deps_hash"
  needs_install=0

  if [ ! -d "$TLDR_SERVICE_ROOT/node_modules" ]; then
    needs_install=1
  elif [ ! -f "$deps_hash_file" ]; then
    needs_install=1
  else
    old_hash=$(cat "$deps_hash_file")
    if [ "$deps_hash" != "$old_hash" ]; then
      needs_install=1
    fi
  fi

  if [ "$needs_install" -eq 1 ]; then
    echo "Installing production dependencies..."
    (cd "$TLDR_SERVICE_ROOT" && npm ci --omit=dev)
    echo "$deps_hash" > "$deps_hash_file"
  else
    echo "Dependencies unchanged; skipping npm ci."
  fi
else
  echo "WARNING: package-lock.json not found; skipping dependency install."
fi

echo "TLDR deployed to $TLDR_SERVICE_ROOT"
