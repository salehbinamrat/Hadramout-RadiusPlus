#!/usr/bin/python3 -I
"""Restricted local Cloudflare Tunnel manager. Secrets only via stdin or tty."""
import fcntl
import getpass
import hashlib
import json
import os
from pathlib import Path
import platform
import re
import signal
import stat
import subprocess
import sys
import tempfile

VERSION = "2026.12.2"
ARTIFACTS = {
    "x86_64": ("amd64", "758796d8fdea3c095a6899865e50a7a80b99d12d63a6e0e881ac14dcb1da51c2"),
    "aarch64": ("arm64", "4dcab96c353485a9b7f3919c2762f2875560553469460c821a696b6f16e2d947"),
}
LOCAL = Path("/usr/local/bin/cloudflared")
PACKAGED = Path("/usr/bin/cloudflared")
UNIT = Path("/etc/systemd/system/cloudflared.service")
TOKEN = Path("/etc/cloudflared/token")
SITE = Path("/etc/nginx/sites-available/salfanet")
CTL = "/usr/bin/systemctl"
CONTROLS = {"start", "stop", "restart", "enable", "disable"}


def run(*args, timeout=30):
    return subprocess.run(args, check=True, timeout=timeout, stdin=subprocess.DEVNULL,
                          stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          env={"PATH": "/usr/sbin:/usr/bin:/sbin:/bin", "LC_ALL": "C"}).stdout


def trusted(path):
    info = path.lstat()
    if (info.st_uid or info.st_mode & 0o022 or path.resolve() != path
            or not (stat.S_ISREG(info.st_mode) or stat.S_ISDIR(info.st_mode))):
        raise ValueError("unsafe path")


def replace(path, content, mode):
    trusted(path.parent)
    if path.exists() or path.is_symlink():
        trusted(path)
    fd, name = tempfile.mkstemp(dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(content)
            stream.flush()
            os.fsync(stream.fileno())
            os.fchmod(stream.fileno(), mode)
        os.replace(name, path)
    finally:
        Path(name).unlink(missing_ok=True)


def install():
    if LOCAL.exists() or PACKAGED.exists():
        raise ValueError("existing installation")
    arch, digest = ARTIFACTS[platform.machine()]
    url = f"https://github.com/cloudflare/cloudflared/releases/download/{VERSION}/cloudflared-linux-{arch}"
    data = run("/usr/bin/curl", "-q", "--proto", "=https", "--proto-redir", "=https",
               "--max-filesize", "104857600", "--max-time", "100", "-fsSL", url, timeout=110)
    if hashlib.sha256(data).hexdigest() != digest:
        raise ValueError("download verification")
    replace(LOCAL, data, 0o755)


def service(binary):
    return f"""# Hadramout RadiusPlus managed tunnel
[Unit]
Description=Cloudflare Tunnel
After=network-online.target
Wants=network-online.target
[Service]
DynamicUser=yes
LoadCredential=tunnel:{TOKEN}
ExecStart={binary} tunnel --no-autoupdate --metrics 127.0.0.1:20241 run --token-file %d/tunnel
Restart=on-failure
RestartSec=10
NoNewPrivileges=yes
PrivateTmp=yes
ProtectHome=yes
ProtectSystem=strict
[Install]
WantedBy=multi-user.target
""".encode()


def validate_token(value):
    if not isinstance(value, str) or not re.fullmatch(r"[A-Za-z0-9_+/-]{40,8192}={0,2}", value):
        raise ValueError("invalid token")
    return value.encode()


def enroll(value):
    binary = LOCAL if LOCAL.exists() else PACKAGED
    trusted(binary)
    existing = run(CTL, "show", UNIT.name, "--property=LoadState", "--value").strip()
    if existing != b"not-found" or UNIT.exists() or UNIT.is_symlink():
        raise ValueError("existing unit")
    # Check the installed agent's capabilities without starting any tunnel.
    if b"--token-file" not in run(str(binary), "tunnel", "run", "--help"):
        raise ValueError("unsupported agent")
    TOKEN.parent.mkdir(mode=0o755, exist_ok=True)
    trusted(TOKEN.parent)
    old = None
    if TOKEN.exists():
        trusted(TOKEN)
        old = TOKEN.read_bytes()
    data = validate_token(value or (old or b"").decode().strip())
    replace(TOKEN, data, 0o600)
    try:
        replace(UNIT, service(binary), 0o644)
        run(CTL, "daemon-reload")
        run(CTL, "enable", "--now", UNIT.name)
        run(CTL, "is-active", "--quiet", UNIT.name)
    except Exception:
        try:
            if UNIT.exists() and UNIT.read_bytes() == service(binary):
                run(CTL, "disable", "--now", UNIT.name)
                UNIT.unlink()
                run(CTL, "daemon-reload")
        finally:
            if old is None:
                TOKEN.unlink(missing_ok=True)
            else:
                replace(TOKEN, old, 0o600)
        raise


def change_port(port):
    if port not in ("80", "8080"):
        raise ValueError("invalid port")
    trusted(SITE)
    original = SITE.read_bytes()
    new = re.sub(rb"^([ \t]*listen[ \t]+(?:(?:\[[^\]]+\]|[\d.]+|\*):)?)(80|8080)(?=\s|;)",
                 lambda m: m[1] + port.encode(), original, flags=re.M)
    if new == original:
        raise ValueError("no listener")
    mode = stat.S_IMODE(SITE.stat().st_mode)
    replace(SITE, new, mode)
    try:
        run("/usr/sbin/nginx", "-t")
        run(CTL, "reload", "nginx.service")
    except Exception:
        replace(SITE, original, mode)
        run("/usr/sbin/nginx", "-t")
        run(CTL, "reload", "nginx.service")
        raise


def dispatch(data):
    action = data["action"]
    if action in CONTROLS and set(data) == {"action"}:
        run(CTL, action, UNIT.name)
    elif action == "install" and set(data) == {"action"}:
        install()
    elif action == "save_token" and set(data) == {"action", "token"}:
        content = validate_token(data["token"])
        TOKEN.parent.mkdir(mode=0o755, exist_ok=True)
        replace(TOKEN, content, 0o600)
    elif action == "install_service" and set(data) == {"action", "token"}:
        enroll(data["token"])
    elif action == "switch_nginx_port" and set(data) == {"action", "port"}:
        change_port(data["port"])
    else:
        raise ValueError("unsupported request")


if __name__ == "__main__":
    try:
        if os.geteuid() != 0:
            raise PermissionError()
        os.umask(0o077)
        if sys.argv[1:] == ["--enroll"] and sys.stdin.isatty():
            request = {"action": "install_service", "token": getpass.getpass("Cloudflare Tunnel token: ").strip()}
        elif len(sys.argv) == 1:
            signal.alarm(5)
            request = json.loads(sys.stdin.buffer.read(10000))
            signal.alarm(0)
        else:
            raise ValueError()
        with open("/run/hadramout-tunnel.lock", "a") as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            dispatch(request)
    except Exception:
        sys.exit(1)
