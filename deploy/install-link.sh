#!/bin/sh
# Install or upgrade Orbit Link: sudo ./install-link.sh ./orbit-link
set -eu
bin=${1:?usage: install-link.sh path/to/orbit-link}
here=$(dirname "$0")
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
id orbit-link >/dev/null 2>&1 || useradd --system --no-create-home --home-dir /var/lib/orbit-link --shell /usr/sbin/nologin orbit-link
install -d -m 0755 /etc/orbit
install -d -m 0700 -o orbit-link -g orbit-link /var/lib/orbit-link
install -m 0755 "$bin" /usr/local/bin/orbit-link
install -m 0644 "$here/orbit-link.service" /etc/systemd/system/orbit-link.service
systemctl daemon-reload
new=
[ -f /etc/orbit/link.env ] || { install -m 0600 "$here/link.env.example" /etc/orbit/link.env; new=1; }
[ -f /etc/orbit/link.json ] || [ -f /var/lib/orbit-link/link.json ] || { install -m 0644 "$here/link.json.example" /etc/orbit/link.json; new=1; }
if [ -n "$new" ]; then
	echo "Fill in /etc/orbit/link.env and /etc/orbit/link.json, then follow 'Orbit Link' in docs/DEPLOY.md."
	echo "Public key of this computer, for MCP tools > Add a computer:"
	runuser -u orbit-link -- /usr/local/bin/orbit-link key
	exit 0
fi
systemctl restart orbit-link
systemctl --no-pager --lines=5 status orbit-link
