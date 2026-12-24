#!/bin/sh
# Install or upgrade the agent: sudo ./install-agent.sh ./orbit-agent
# Leaves the old orbit server alone, so it stays available for rollback.
set -eu
bin=${1:?usage: install-agent.sh path/to/orbit-agent}
here=$(dirname "$0")
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
install -d -m 0755 /etc/orbit
install -m 0755 "$bin" /usr/local/bin/orbit-agent
install -m 0644 "$here/orbit-agent.service" /etc/systemd/system/orbit-agent.service
systemctl daemon-reload
if [ ! -f /etc/orbit/agent.env ]; then
	install -m 0600 "$here/agent.env.example" /etc/orbit/agent.env
	echo "created /etc/orbit/agent.env: fill it in, then run: systemctl enable --now orbit-agent"
	exit 0
fi
systemctl restart orbit-agent
systemctl --no-pager --lines=5 status orbit-agent
