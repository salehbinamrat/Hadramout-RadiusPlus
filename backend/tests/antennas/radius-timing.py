"""Single PAP timing series for the offline, disposable FreeRADIUS fixture."""
import io
import json
import os
import statistics
import time
from importlib.metadata import version
from pathlib import Path

from pyrad import packet
from pyrad.client import Client
from pyrad.dictionary import Dictionary


def main():
    if (not Path('/.dockerenv').exists() or set(os.listdir('/sys/class/net')) != {'lo'}
            or os.environ.get('ANTENNA_DISPOSABLE') != 'yes'):
        raise SystemExit('This probe requires an isolated lab container without a network adapter.')
    # 2.4 may parse binary attributes as hex and fail before sending a request.
    if version('pyrad') != '2.6.0':
        raise SystemExit('Use the pinned pyrad 2.6.0 lab client.')
    attributes = Dictionary(io.StringIO(
        'ATTRIBUTE User-Name 1 string\nATTRIBUTE User-Password 2 string\n'
        'ATTRIBUTE NAS-IP-Address 4 ipaddr\nATTRIBUTE Message-Authenticator 80 octets\n'))
    client = Client(server='127.0.0.1', secret=Path('/run/radius-lab-key').read_bytes().strip(),
                    dict=attributes, retries=1, timeout=1)
    timings = []
    for i in range(1240):
        req = client.CreateAuthPacket(code=packet.AccessRequest, User_Name='phase5a',
                                      NAS_IP_Address='127.0.0.1')
        req['User-Password'] = req.PwCrypt('lab-only-5a')
        req.add_message_authenticator()
        start = time.perf_counter_ns()
        response = client.SendPacket(req)
        elapsed_us = (time.perf_counter_ns() - start) / 1000
        if response.code != packet.AccessAccept:
            raise SystemExit('Unexpected lab response')
        if i >= 40:
            timings.append(elapsed_us)
        time.sleep(0.005)
    timings.sort()
    n = len(timings)
    print(json.dumps(dict(n=n, p50_us=statistics.median(timings), p95_us=timings[int(.95*n)-1],
                          p99_us=timings[int(.99*n)-1], max_us=max(timings))))


if __name__ == '__main__':
    main()
