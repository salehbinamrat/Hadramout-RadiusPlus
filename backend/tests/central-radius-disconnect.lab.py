"""A three-session simulated NAS. No external network or production credentials."""
from importlib.metadata import version
from pathlib import Path
import io
import os
import socket

from pyrad import packet
from pyrad.dictionary import Dictionary


def main():
    if (not Path('/.dockerenv').exists() or os.listdir('/sys/class/net') != ['lo']
            or os.environ.get('V24_DISPOSABLE_DB') != 'yes' or version('pyrad') != '2.6.0'):
        raise SystemExit('Use the offline Debian lab and pyrad 2.6.0.')
    attrs = Dictionary(io.StringIO(
        'ATTRIBUTE User-Name 1 string\nATTRIBUTE NAS-IP-Address 4 ipaddr\n'
        'ATTRIBUTE Acct-Session-Id 44 string\n'))
    secret = Path('/run/radius-lab-key').read_bytes().strip()
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as listener:
        listener.bind(('127.0.0.1', 3799))
        listener.settimeout(15)
        print('ready', flush=True)
        for user, session, result in (('001235', 'dc-ok', packet.DisconnectACK),
                                      ('001236', 'dc-refused', packet.DisconnectNAK),
                                      ('001234', 'test-alpha', packet.DisconnectACK)):
            data, addr = listener.recvfrom(4096)
            req = packet.CoAPacket(packet=data, secret=secret, dict=attrs)
            if (addr[0] != '127.0.0.1' or req.code != packet.DisconnectRequest
                    or not req.VerifyCoARequest() or req['User-Name'] != [user]
                    or req['Acct-Session-Id'] != [session] or req['NAS-IP-Address'] != ['127.0.0.1']):
                raise RuntimeError('Unexpected Disconnect-Request')
            if session == 'test-alpha':
                # Drop the first request. The retry must be for this same session.
                data, addr = listener.recvfrom(4096)
                retry = packet.CoAPacket(packet=data, secret=secret, dict=attrs)
                if (addr[0] != '127.0.0.1' or retry.code != packet.DisconnectRequest
                        or not retry.VerifyCoARequest() or retry['User-Name'] != [user]
                        or retry['Acct-Session-Id'] != [session] or retry['NAS-IP-Address'] != ['127.0.0.1']):
                    raise RuntimeError('Unexpected disconnect retry')
                req = retry
            reply = req.CreateReply()
            reply.code = result
            listener.sendto(reply.ReplyPacket(), addr)
        listener.settimeout(1)
        try:
            listener.recvfrom(4096)
        except socket.timeout:
            return
        raise RuntimeError('Repeated disconnect during cooldown')


if __name__ == '__main__':
    main()
