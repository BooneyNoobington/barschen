#!/bin/sh
# Installs Barschen as a rootless Podman service under its own unprivileged
# account. Run as root from the source checkout:
#
#     sudo deploy/setup.sh            # account name defaults to "barschen"
#     sudo deploy/setup.sh someuser
#
# Re-run it after pulling new code: it copies the source again, rebuilds the
# image and restarts the service. The data volume is kept.
set -eu

user="${1:-barschen}"
src="$(cd "$(dirname "$0")/.." && pwd)"

if [ "$(id -u)" -ne 0 ]; then
    echo "Please run as root: sudo $0 $*" >&2
    exit 1
fi

# 1. Service account: no password, no login shell.
if ! id "$user" >/dev/null 2>&1; then
    useradd --create-home --shell "$(command -v nologin || echo /usr/sbin/nologin)" "$user"
    echo "Created user $user"
fi
home="$(getent passwd "$user" | cut -d: -f6)"
uid="$(id -u "$user")"

# 2. Rootless Podman needs subordinate UID/GID ranges for the account.
for kind in uid gid; do
    file="/etc/sub$kind"
    touch "$file"
    if ! grep -q "^$user:" "$file"; then
        start="$(awk -F: 'BEGIN { m = 100000 } { e = $2 + $3; if (e > m) m = e } END { print m }' "$file")"
        usermod "--add-sub${kind}s" "$start-$((start + 65535))" "$user"
        echo "Assigned sub$kind range $start-$((start + 65535)) to $user"
    fi
done

# 3. Keep the account's systemd instance running without anybody logged in.
loginctl enable-linger "$user"
systemctl start "user@$uid.service"

# 4. Source copy for the image build (the .build unit reads ~/barschen-src).
rm -rf "$home/barschen-src"
mkdir -p "$home/barschen-src"
tar -C "$src" \
    --exclude=./node_modules --exclude=./client/dist --exclude=./data --exclude=./.git \
    --exclude='*.db' --exclude='*.db-wal' --exclude='*.db-shm' \
    -cf - . | tar -C "$home/barschen-src" -xf -

# 5. Quadlet units.
units="$home/.config/containers/systemd"
mkdir -p "$units"
cp "$src/deploy/barschen.build" "$src/deploy/barschen.container" "$src/deploy/barschen-data.volume" "$units/"
chown -R "$user:" "$home/barschen-src" "$home/.config"

# 6. Build and (re)start inside the account's own systemd.
run() { systemctl --user -M "$user@" "$@"; }
run daemon-reload
echo "Building the image (takes a few minutes the first time) ..."
run restart barschen-build.service
run restart barschen.service

echo
echo "Barschen is running as $user on 127.0.0.1:3112."
echo "Status: sudo systemctl --user -M $user@ status barschen"
echo "Logs:   sudo journalctl _SYSTEMD_USER_UNIT=barschen.service -f"
