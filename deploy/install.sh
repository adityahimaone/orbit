#!/bin/sh
# Install or upgrade on the VPS: sudo ./install.sh ./orbit
# Never overwrites an existing /etc/orbit/orbit.env.
set -eu
bin=${1:?usage: install.sh path/to/orbit-binary}
here=$(dirname "$0")
[ "$(id -u)" = 0 ] || { echo "run with sudo" >&2; exit 1; }
id orbit >/dev/null 2>&1 || useradd --system --home /var/lib/orbit --shell /usr/sbin/nologin orbit
install -d -m 0700 -o orbit -g orbit /var/lib/orbit
install -d -m 0755 /etc/orbit
install -m 0755 "$bin" /usr/local/bin/orbit
install -m 0755 "$here/orbitctl" /usr/local/bin/orbitctl
install -m 0644 "$here/orbit.service" /etc/systemd/system/orbit.service
if [ ! -f /etc/orbit/orbit.env ]; then
	(umask 077; sed "s/^ORBIT_PIN_PEPPER=.*/ORBIT_PIN_PEPPER=$(od -An -N32 -tx1 /dev/urandom | tr -d ' \n')/" "$here/orbit.env.example" > /etc/orbit/orbit.env)
	echo "created /etc/orbit/orbit.env: fill it in, then run: systemctl enable --now orbit"
	systemctl daemon-reload
	exit 0
fi
systemctl daemon-reload
systemctl restart orbit
systemctl --no-pager --lines=5 status orbit
