#!/bin/zsh
# 生成可直接放进 GitHub Pages 的 jinsb 源（repo.json / packages / icons）。
set -e
ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"
python3 tools/make_source.py source -o .
touch .nojekyll
echo "built: $ROOT/repo.json"
