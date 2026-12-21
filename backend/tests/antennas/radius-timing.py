"""Single PAP timing series for the offline, disposable FreeRADIUS fixture."""
from concurrent.futures import ThreadPoolExecutor
from uuid import uuid4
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


def distribution(values):
    values = sorted(values)
    n = len(values)
    return dict(n=n, p50_us=statistics.median(values), p95_us=values[int(.95*n)-1],
                p99_us=values[int(.99*n)-1], max_us=values[-1])


def account(client, session):
    # The second Stop must be acknowledged but must not add usage or a row.
    elapsed = []
    for status, step in [(1, 0), (3, 1), (2, 2), (2, 2)]:
        req = client.CreateAcctPacket(code=packet.AccountingRequest, User_Name='phase5a',
                                      NAS_IP_Address='127.0.0.1', NAS_Port=12,
                                      Acct_Session_Id=session, Acct_Status_Type=status,
                                      Acct_Session_Time=60 * step, Acct_Input_Octets=1000 * step,
                                      Acct_Output_Octets=500 * step)
        start = time.perf_counter_ns()
        response = client.SendPacket(req)
        elapsed.append((time.perf_counter_ns() - start) / 1000)
        if response.code != packet.AccountingResponse:
            raise SystemExit('Unexpected accounting response')
    return elapsed


def main():
    if (not Path('/.dockerenv').exists() or set(os.listdir('/sys/class/net')) != {'lo'}
            or os.environ.get('ANTENNA_DISPOSABLE') != 'yes'):
        raise SystemExit('This probe requires an isolated lab container without a network adapter.')
    # 2.4 may parse binary attributes as hex and fail before sending a request.
    if version('pyrad') != '2.6.0':
        raise SystemExit('Use the pinned pyrad 2.6.0 lab client.')
    attributes = Dictionary(io.StringIO(
        'ATTRIBUTE User-Name 1 string\nATTRIBUTE User-Password 2 string\n'
        'ATTRIBUTE NAS-Port 5 integer\nATTRIBUTE Acct-Status-Type 40 integer\n'
        'ATTRIBUTE Acct-Input-Octets 42 integer\nATTRIBUTE Acct-Output-Octets 43 integer\n'
        'ATTRIBUTE Acct-Session-Id 44 string\nATTRIBUTE Acct-Session-Time 46 integer\n'
        'ATTRIBUTE NAS-IP-Address 4 ipaddr\nATTRIBUTE Message-Authenticator 80 octets\n'))
    def local_client():
        return Client(server='127.0.0.1', secret=Path('/run/radius-lab-key').read_bytes().strip(),
                      dict=attributes, retries=1, timeout=1)

    client = local_client()
    mixed = os.environ.get('ANTENNA_LAB_ACCOUNTING') == 'yes'
    timings, sessions = [], []
    with ThreadPoolExecutor(max_workers=1) as executor:
        if mixed:
            writer = local_client()
            prefix = 'load-' + uuid4().hex + '-'
        for i in range(1240):
            req = client.CreateAuthPacket(code=packet.AccessRequest, User_Name='phase5a',
                                          NAS_IP_Address='127.0.0.1')
            req['User-Password'] = req.PwCrypt('lab-only-5a')
            req.add_message_authenticator()
            if mixed and i >= 40 and i % 20 == 0:
                # One writer with its own UDP socket. Refuse a growing backlog.
                if sessions and not sessions[-1].done():
                    raise SystemExit('Accounting missed its next slot')
                sessions.append(executor.submit(account, writer, prefix + str(i)))
            start = time.perf_counter_ns()
            response = client.SendPacket(req)
            elapsed_us = (time.perf_counter_ns() - start) / 1000
            if response.code != packet.AccessAccept:
                raise SystemExit('Unexpected lab response')
            if i >= 40:
                timings.append(elapsed_us)
            time.sleep(0.005)
    result = distribution(timings)
    if mixed:
        result['accounting'] = distribution([v for job in sessions for v in job.result()])
    print(json.dumps(result))


if __name__ == '__main__':
    main()
