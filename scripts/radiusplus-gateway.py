#!/usr/bin/env python3
"""Read-only Linux diagnostics. No network probes, configuration reads or private keys."""
import argparse
import ipaddress
import json
import re
import shutil
import subprocess
import sys
import time
from pathlib import Path

BIN_PATH = "/usr/sbin:/usr/bin:/sbin:/bin"
PRIVATE = [ipaddress.ip_network(n) for n in ("10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16")]


def read(*args):
    return subprocess.run(args, env={"PATH": BIN_PATH, "LC_ALL": "C"}, timeout=5,
                          stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                          text=True, check=True).stdout.strip()


def forwarding():
    return Path("/proc/sys/net/ipv4/ip_forward").read_text().strip() == "1"


def private_host(addr):
    value = ipaddress.IPv4Address(addr)
    if not any(value in block for block in PRIVATE):
        raise ValueError()
    return str(value)


def peer_rows(data, now):
    # The first column of each wg query joins rows in memory. Never export it.
    def rows(name):
        result = {}
        for line in data[name].splitlines():
            key, info = line.split(maxsplit=1)
            if not key or key in result:
                raise ValueError()
            result[key] = info
        return result

    allowed, activity, transfer = map(rows, ("allowed-ips", "latest-handshakes", "transfer"))
    if allowed.keys() != activity.keys() or allowed.keys() != transfer.keys():
        raise ValueError()
    peers = []
    for key, networks in allowed.items():
        ips = []
        for host in networks.replace(",", " ").split():
            addr, bits = host.split("/")
            if bits != "32":
                raise ValueError()
            ips.append(private_host(addr))
        stamp = int(activity[key])
        rx, tx = map(int, transfer[key].split())
        if not ips or min(stamp, rx, tx) < 0 or stamp > now:
            raise ValueError()
        peers.append({"allowed": ips, "age": now-stamp if stamp else None, "rx": rx > 0, "tx": tx > 0})
    return peers


def check(iface):
    if not re.fullmatch(r"[a-zA-Z][a-zA-Z0-9_-]{0,14}", iface):
        raise ValueError()
    devices = json.loads(read("ip", "-j", "-4", "address", "show", "dev", iface))
    device, = devices
    if device["ifname"] != iface or "UP" not in device["flags"]:
        raise ValueError()
    address, = device["addr_info"]
    local = private_host(address["local"])
    if address["prefixlen"] != 32:
        raise ValueError()
    port = int(read("wg", "show", iface, "listen-port"))
    if not 1 <= port <= 65535:
        raise ValueError()
    data = {name: read("wg", "show", iface, name) for name in ("allowed-ips", "latest-handshakes", "transfer")}
    now = int(time.time())
    return {"version": 1, "at": now, "local": local, "port": port,
            "forward": forwarding(), "peers": peer_rows(data, now)}


def preflight():
    tools = {name: bool(shutil.which(name, path=BIN_PATH)) for name in ("wg", "wg-quick", "ip", "systemctl")}
    return {"tools": tools, "ipv4Forwarding": forwarding(),
            "rebootRequested": Path("/run/reboot-required").exists(),
            "freeRootMiB": shutil.disk_usage("/").free // (1024 * 1024)}



def route_check(subnet):
    """Check all IPv4 routing tables without exporting local network inventory."""
    target = ipaddress.IPv4Network(subnet, strict=True)
    if target.prefixlen != 24 or not any(target.subnet_of(block) for block in PRIVATE):
        raise ValueError()
    routes = json.loads(read("ip", "-j", "-4", "route", "show", "table", "all"))
    if not isinstance(routes, list):
        raise ValueError()
    overlaps = 0
    for route in routes:
        destination = route["dst"]
        if destination in ("default", "0.0.0.0/0"):
            continue
        network = ipaddress.IPv4Network(destination, strict=False)
        if target.overlaps(network):
            overlaps += 1
    return {"version": 1, "subnet": str(target), "overlapCount": overlaps,
            "clear": overlaps == 0}


def main():
    parser = argparse.ArgumentParser(description="فحص محلي للقراءة فقط دون اتصال بالخادم البعيد")
    commands = parser.add_subparsers(dest="mode", required=True)
    commands.add_parser("preflight")
    commands.add_parser("check").add_argument("iface")
    commands.add_parser("routes").add_argument("subnet")
    args = parser.parse_args()
    try:
        if args.mode == "preflight":
            result = preflight()
        elif args.mode == "routes":
            result = route_check(args.subnet)
        else:
            result = check(args.iface)
        print(json.dumps(result, separators=(",", ":")))
    except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError):
        print("تعذّر الفحص. تحقق من الأدوات والصلاحيات وواجهة WireGuard النشطة وعناوين IPv4 الخاصة /32 والساعة.",
              file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
