#!/usr/bin/env bash
# Runs in CI on a real Windows and a real Mac, see desktop-app.yml. It changes the Orbit Link of the
# computer it runs on, so never run it on your own.
set -euo pipefail
[ "${CI:-}" = true ] || { echo "only for CI"; exit 1; }
cd "$(dirname "$0")"

root=$(cd ../.. && pwd)
tmp=$root/desktop/src-tauri/target/try-link
mkdir -p "$tmp"
if [ "$(uname)" = Darwin ]; then
  ext='' old_name="orbit-link-darwin-$(go env GOARCH)" settings="$HOME/Library/Application Support/orbit-link"
else
  # Git, Go and the test do not know the paths of Git Bash.
  root=$(cygpath -m "$root") tmp=$(cygpath -m "$tmp") ext=.exe old_name=orbit-link-windows-amd64.exe settings=$(cygpath -u "$APPDATA")/orbit-link
fi
old=$tmp/orbit-link$ext
export ORBIT_LINK_BIN=$tmp/new-orbit-link$ext

built=$(git -C "$root" log -1 --format=%ct -- cmd/orbit-link internal go.mod)
(cd "$root" && go build -ldflags="-X github.com/adityahimaone/orbit/internal/link.built=$built" -o "$ORBIT_LINK_BIN" ./cmd/orbit-link)
# The last one from before the desktop app.
gh release download v0.4.0 --repo "$GITHUB_REPOSITORY" --pattern "$old_name" --output "$tmp/old$ext" --clobber
chmod +x "$tmp/old$ext"

desk() { echo "$1" | "$ORBIT_LINK_BIN" desk; echo; }
stop() {
  if [ "$ext" ]; then taskkill /F /IM orbit-link.exe > /dev/null 2>&1 || true; else launchctl bootout "gui/$(id -u)/space.adityahimaone.orbit-link" 2> /dev/null || true; fi
  sleep 1
}
fresh() { stop; echo '{"servers":[]}' > "$settings/link.json"; cp "$tmp/old$ext" "$old"; "$old" install; sleep 1; }
connects() {
  echo "== $1"
  cargo test --locked -- --exact engine::tests::replaces_and_starts_the_real_one --nocapture > "$tmp/out" 2>&1 || { tail -n 30 "$tmp/out"; echo "-- log"; tail -n 20 "$settings/link.log"; exit 1; }
  grep -a "Orbit Link answers" "$tmp/out"
}
says() { grep -aq "\"broken\":\"$1\"" "$tmp/out" || { echo "does not say $1"; exit 1; }; }

desk '{"op":"setup","args":{"url":"https://orbit.invalid","id":"a","secret":"b"}}'
fresh; connects "an older one runs"
stop; connects "it was stopped"

fresh
[ "$ext" ] && rm -f "$settings/link.pid"
connects "an older one runs that nothing knows of"

fresh
echo '{"servers":[{"name":"notes","command":["node","x.js"],"secrets":["NOTES_TOKEN"],"tools":["*"]}]}' > "$settings/link.json"
connects "a server has no secret yet"

fresh
printf 'http://orbit.invalid\n' | "$old" set ORBIT_URL > /dev/null
connects "the saved address is wrong"; says bad_address
printf 'orbit.invalid\n' | "$old" set ORBIT_URL > /dev/null
stop; connects "the saved address has no https://"; says ''

echo '{ "servers": [ }' > "$settings/link.json"
stop; connects "link.json has a mistake"; says bad_config
echo '{"servers":[]}' > "$settings/link.json"

forget() { if [ "$ext" ]; then rm -f "$settings/secrets.json"; else for n in ORBIT_URL CF_ACCESS_CLIENT_ID CF_ACCESS_CLIENT_SECRET; do security delete-generic-password -s orbit-link -a $n > /dev/null 2>&1 || true; done; fi; }
fresh; stop; forget
connects "it starts at login, but its values were never saved"; says missing_value
desk '{"op":"setup","args":{"url":"orbit.invalid","id":"a","secret":"b"}}'
for i in $(seq 35); do sleep 2; grep -aq "orbit.invalid/api/agent/link" <(tail -n 2 "$settings/link.log") && break; [ "$i" = 35 ] && { echo "did not go on by itself"; exit 1; }; done
echo "went on by itself"

echo "== a setup that comes from another computer"
desk '{"op":"pack"}' > "$tmp/packed"
stop; forget
# The file and the code go in, and all three values are there again.
node -e '
  const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")).result
  console.log(JSON.stringify({ op: "unpack", args: { file: p.file, code: p.code.toLowerCase() } }))' "$tmp/packed" | "$ORBIT_LINK_BIN" desk > "$tmp/unpacked"
grep -q '"id":true.*"secret":true,"url":"https://orbit.invalid"' "$tmp/unpacked" || { cat "$tmp/unpacked"; exit 1; }
connects "after that"; says ''

stop
"$old" uninstall
connects "it was set up once, but nothing starts it at login"
stop; "$ORBIT_LINK_BIN" uninstall
echo "all fine"
