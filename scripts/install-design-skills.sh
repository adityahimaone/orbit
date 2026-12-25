#!/usr/bin/env sh
# Installs the two design skills docs/DESIGN.md asks for into ~/.claude/skills, from their own repositories
# at pinned commits. Existing copies are left alone.
set -eu
dest="${CLAUDE_SKILLS_DIR:-$HOME/.claude/skills}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

install() { # name repository commit path
  if [ -d "$dest/$1" ]; then echo "$1: already installed"; return; fi
  git init -q "$work/$1"
  git -C "$work/$1" fetch -q --depth 1 "$2" "$3"
  git -C "$work/$1" checkout -q FETCH_HEAD
  mkdir -p "$dest"
  cp -R "$work/$1/$4" "$dest/$1"
  echo "$1: installed from $2 at $3"
}

install ui-ux-pro-max https://github.com/nextlevelbuilder/ui-ux-pro-max-skill.git 7ecc21c1736bb0ed0fe677e78b6c9d4e551770df .claude/skills/ui-ux-pro-max
install emil-design-eng https://github.com/emilkowalski/skill.git 82d613b20ae1ef6e8c1951232d8f8edabf784f95 skills/emil-design-eng
