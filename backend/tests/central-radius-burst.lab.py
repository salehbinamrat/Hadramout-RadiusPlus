"""Bounded successful sign-ins on synthetic cards in the offline SQL/REST fixture."""
from concurrent.futures import ThreadPoolExecutor
from importlib.metadata import version
from pathlib import Path
from threading import Barrier
from time import perf_counter
from math import ceil
import os
import io
import json
import sys

from pyrad import packet
from pyrad.client import Client
from pyrad.dictionary import Dictionary


def main():
    if (not Path('/.dockerenv').exists() or os.listdir('/sys/class/net') != ['lo']
            or os.environ.get('V24_DISPOSABLE_DB') != 'yes' or version('pyrad') != '2.6.0'):
        raise SystemExit('Use the offline Debian lab and pyrad 2.6.0.')
    cards = json.load(sys.stdin)
    if len(set(cards)) != 160 or len(cards) != 160:
        raise SystemExit('Expected 160 distinct fixture cards.')
    attrs = Dictionary(io.StringIO(
        'ATTRIBUTE User-Name 1 string\nATTRIBUTE User-Password 2 string\n'
        'ATTRIBUTE NAS-IP-Address 4 ipaddr\nATTRIBUTE NAS-Port 5 integer\n'
        'ATTRIBUTE Class 25 octets\nATTRIBUTE Acct-Status-Type 40 integer\n'
        'ATTRIBUTE Acct-Session-Id 44 string\nATTRIBUTE Message-Authenticator 80 octets\n'))
    secret = Path('/run/radius-lab-key').read_bytes().strip()
    # Keep the 4 s lab receive timeout to distinguish late replies from loss.
    budget = int(os.environ.get('HR_ROUTER_TIMEOUT_MS', '3000'))
    if not 1 <= budget <= 4000:
        raise SystemExit('Router timeout must fit within the laboratory observation window.')
    offset = 0
    for size in (10, 50, 100):
        ready = Barrier(size, timeout=10)

        def sign_in(idx):
            client = Client(server='127.0.0.1', secret=secret, dict=attrs, retries=1, timeout=4)
            # pyrad enables SO_REUSEADDR. Keep a distinct source port per client
            # in the isolated namespace so another socket cannot receive its reply.
            client.bind(('127.0.0.1', 21000 + idx))
            params = dict(User_Name=cards[idx], NAS_IP_Address='127.0.0.1', NAS_Port=idx+100)
            request = client.CreateAuthPacket(code=packet.AccessRequest, **params)
            request['User-Password'] = request.PwCrypt(cards[idx])
            request.add_message_authenticator()
            ready.wait()
            start = perf_counter()
            response = client.SendPacket(request)
            ms = (perf_counter() - start) * 1000
            if response.code != packet.AccessAccept or len(response['Class'][0]) != 18:
                raise RuntimeError('Unexpected admission response')
            for status in (1, 2):
                req = client.CreateAcctPacket(code=packet.AccountingRequest, **params,
                                              Acct_Status_Type=status, Class=response['Class'][0],
                                              Acct_Session_Id='hr-burst-' + str(idx))
                if client.SendPacket(req).code != packet.AccountingResponse:
                    raise RuntimeError('Missing accounting acknowledgement')
            return ms

        with ThreadPoolExecutor(max_workers=size) as pool:
            jobs = [pool.submit(sign_in, i) for i in range(offset, offset + size)]
        durations = sorted(job.result() for job in jobs if job.exception() is None)
        print(json.dumps(dict(n=size, completed=len(durations),
                              router_timeout_ms=budget, late=sum(ms >= budget for ms in durations),
                              max_ms=round(durations[-1],2) if durations else None,
                              p95_ms=round(durations[ceil(len(durations)*.95)-1], 2) if durations else None)),
              flush=True)
        if len(durations) != size:
            print([type(job.exception()).__name__ for job in jobs if job.exception()])
            raise SystemExit('Unexpected loss or refusal under load')
        offset += size


if __name__ == '__main__':
    main()
