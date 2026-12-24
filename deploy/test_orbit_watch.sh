#!/bin/sh
# Runs orbit-watch.sh against a fake agent and notifier.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
dir=$(mktemp -d)
trap 'rm -rf "$dir"' EXIT
mkdir "$dir/bin"
printf '#!/bin/sh\nprintf "%%s\\n" "$1" | head -1 >>"%s/sent"\n' "$dir" >"$dir/bin/notify"
cat >"$dir/bin/systemctl" <<EOF
#!/bin/sh
case "\$1" in show) echo 0 ;; is-active) [ -f "$dir/active" ] ;; esac
EOF
chmod +x "$dir/bin/notify" "$dir/bin/systemctl"
touch "$dir/sent" "$dir/active"
# A machine that has just started must not decide the result.
echo "100000.00 0" >"$dir/uptime"
run() { ORBIT_UPTIME="$dir/uptime" PATH="$dir/bin:$PATH" ORBIT_MARK="$dir/mark" STATE_DIRECTORY="$dir" ORBIT_NOTIFY="$dir/bin/notify" ORBIT_WATCH_SECONDS="${1:-900}" sh "$here/orbit-watch.sh"; }
expect() { [ "$(wc -l <"$dir/sent")" -eq "$1" ] || { echo "FAIL: $2" >&2; cat "$dir/sent" >&2; exit 1; }; }

touch "$dir/mark"; run; expect 0 "fresh data is fine"
touch -d '20 minutes ago' "$dir/mark"
rm "$dir/active"; run; expect 0 "a stopped agent is reported by Orbit, not here"
touch "$dir/active"; run; expect 1 "an outage sends a message"
grep -q '20 min' "$dir/sent"
run; expect 1 "one message per outage"
touch "$dir/mark"; run; expect 2 "one message when it is over"
grep -q 'works again' "$dir/sent"
run; expect 2 "nothing after that"
rm "$dir/mark"; echo "120.00 0" >"$dir/uptime"; run; expect 2 "a fresh agent gets time to send"
echo OK
