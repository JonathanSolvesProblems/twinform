#!/usr/bin/env sh
# Public ServiceNow applications used as test catalogs. They carry no licence, so they are
# fetched, not redistributed. Pinned by commit so every result in results/ is reproducible.
set -e
mkdir -p data/fixtures
fetch() { # repo commit
  dir="data/fixtures/$(echo "$1" | tr '/' '_')"
  [ -d "$dir/.git" ] || git clone -q "https://github.com/$1" "$dir"
  git -C "$dir" fetch -q --depth 1 origin "$2" 2>/dev/null || true
  git -C "$dir" checkout -q "$2"
}
fetch CBIIT/Tissue-Resource-Request 40b2a2c77f679b36f9beb9fcc387e963b182002f
fetch platform-experience/sample-app-loan-process 301c812a0878b411b4c7d411fbabdee64d1f9ac6
