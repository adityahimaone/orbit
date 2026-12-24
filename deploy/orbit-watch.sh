#!/bin/sh
# Tells you on Telegram when Orbit itself stops: Orbit can not report its own outage.
# The agent refreshes a file each time Orbit accepts its data and is still running its
# checks. This looks at the file's age and sends one message, then one when it is over.
set -eu
mark=${ORBIT_MARK:-/run/orbit-agent/accepted}
state=${STATE_DIRECTORY:-/var/lib/orbit-watch}/since
notify=${ORBIT_NOTIFY:-/usr/local/bin/vps-notify.sh}
limit=${ORBIT_WATCH_SECONDS:-900}
now=$(date +%s)

last=$(stat -Lc %Y "$mark" 2>/dev/null || echo 0)
if [ "$last" -gt 0 ] && [ $((now - last)) -lt "$limit" ]; then
	if [ -f "$state" ]; then
		"$notify" "🟢 Orbit works again, after $(((now - $(cat "$state")) / 60)) min."
		rm -f "$state"
	fi
	exit 0
fi
[ ! -f "$state" ] || exit 0
# A stopped or just started agent is not an Orbit outage, and Orbit reports a silent agent.
started=$(systemctl show -p ActiveEnterTimestampMonotonic --value orbit-agent 2>/dev/null || echo 0)
systemctl is-active --quiet orbit-agent || exit 0
up=$(cut -d. -f1 "${ORBIT_UPTIME:-/proc/uptime}")
[ $((up - ${started:-0} / 1000000)) -ge "$limit" ] || exit 0
[ "$last" -gt 0 ] || last=$((now - limit))
"$notify" "🔴 Orbit has not accepted data from this VPS for $(((now - last) / 60)) min, so its alerts may be off too.
Check: journalctl -u orbit-agent -n 20"
echo "$last" >"$state"
