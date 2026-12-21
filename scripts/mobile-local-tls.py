"""Opt-in LAN certificates for the stock Debian Nginx IP listener."""
import base64
import fcntl
import hashlib
import ipaddress
import json
import os
from pathlib import Path
import shutil
import socket
import ssl
import subprocess
import sys
import tempfile
import time

STATE = Path('/etc/hadramout-mobile')
CERT = Path('/etc/ssl/certs/nginx-selfsigned.crt')
KEY = Path('/etc/ssl/private/nginx-selfsigned.key')
NETWORKS = tuple(map(ipaddress.ip_network, ['10.0.0.0/8', '172.16.0.0/12', '192.168.0.0/16']))


def run(*args, cwd=None):
    return subprocess.run(args, cwd=cwd, check=True, timeout=20, stdout=subprocess.PIPE,
                          stderr=subprocess.PIPE, stdin=subprocess.DEVNULL).stdout


def validate(address):
    ip = ipaddress.IPv4Address(address)
    if not any(ip in net for net in NETWORKS):
        raise ValueError('يلزم عنوان خاص بالشبكة المحلية.')
    return str(ip)


def generate(folder, address):
    address = validate(address)

    def openssl(*args):
        return run('openssl', *args, cwd=folder)

    def request(name, cn, *args):
        openssl('req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:P-256',
                '-nodes', '-keyout', name+'.key', '-out', name, '-subj', '/CN='+cn, *args)

    request('ca', 'Hadramout LAN', '-x509', '-days', '400',
            '-addext', 'basicConstraints=critical,CA:TRUE,pathlen:0',
            '-addext', 'keyUsage=critical,keyCertSign,cRLSign')
    request('leaf', address)
    (folder/'extensions').write_text('basicConstraints=critical,CA:FALSE\nkeyUsage=critical,digitalSignature\n'
                                     'extendedKeyUsage=serverAuth\nsubjectAltName=IP:'+address+'\n')
    openssl('x509', '-req', '-in', 'leaf', '-CA', 'ca', '-CAkey', 'ca.key', '-CAcreateserial',
            '-days', '365', '-extfile', 'extensions', '-out', 'leaf.crt')
    (folder/'ca.key').unlink()
    openssl('verify', '-purpose', 'sslserver', '-verify_ip', address, '-CAfile', 'ca', 'leaf.crt')
    der = openssl('x509', '-in', 'ca', '-outform', 'DER')
    return {'origin': 'https://'+address, 'localCa': base64.b64encode(der).decode('ascii')}


def pin(pairing):
    return hashlib.sha256((pairing['origin']+'\n'+pairing['localCa']).encode()).hexdigest()[:16].upper()


def write(path, data, mode):
    with tempfile.NamedTemporaryFile(dir=path.parent, delete=False) as f:
        temp = Path(f.name)
        try:
            f.write(data)
            f.flush()
            os.fchmod(f.fileno(), mode)
            os.fsync(f.fileno())
            os.replace(temp, path)
        finally:
            temp.unlink(missing_ok=True)


def replace_pair(cert, key):
    write(KEY, key, 0o600)
    write(CERT, cert, 0o644)
    run('nginx', '-t')
    run('systemctl', 'reload', 'nginx')


def verify_listener(address, pairing):
    context = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    context.load_verify_locations(cadata=base64.b64decode(pairing['localCa']))
    for attempt in range(5):
        try:
            with socket.create_connection((address, 443), timeout=2) as sock:
                with context.wrap_socket(sock, server_hostname=address):
                    return
        except OSError:
            if attempt == 4:
                raise
            time.sleep(0.4)


def switch(action, address=None):
    backup = STATE/'original'
    public = STATE/'pairing.json'
    for file in (KEY, CERT):
        if file.is_symlink() or not file.is_file() or file.stat().st_uid != os.geteuid():
            raise ValueError('تعذّر التحقق من ملفات الشهادة.')
    previous = (CERT.read_bytes(), KEY.read_bytes())
    if action == 'pin':
        data = json.loads(public.read_text())
        verify_listener(validate(data['origin'].removeprefix('https://')), data)
        print(data['origin'], pin(data))
        return
    if action == 'rollback':
        if backup.is_symlink() or not backup.is_dir():
            raise ValueError('لم تُحفظ شهادة سابقة.')
        for idx, name in enumerate(['crt', 'key']):
            if previous[idx] not in ((backup/name).read_bytes(), (backup/('new.'+name)).read_bytes()):
                raise ValueError('تغيرت الشهادة خارج الأداة. راجع المسؤول.')
        try:
            replace_pair((backup/'crt').read_bytes(), (backup/'key').read_bytes())
            public.unlink(missing_ok=True)
        except BaseException:
            replace_pair(*previous)
            raise
        shutil.rmtree(backup)
        print('تمت استعادة الشهادة السابقة.')
        return

    address = validate(address)
    assigned = json.loads(run('ip', '-j', '-4', 'addr'))
    if not any(row['local'] == address for dev in assigned for row in dev['addr_info']):
        raise ValueError('العنوان غير موجود على هذا الجهاز.')
    if public.exists() or backup.exists():
        raise ValueError('يوجد إعداد سابق. استخدم pin للفحص أو rollback للاستعادة قبل إعادة التجهيز.')
    subject = run('openssl', 'x509', '-in', CERT, '-noout', '-subject', '-issuer', '-nameopt', 'RFC2253').splitlines()
    if subject[0].removeprefix(b'subject=') != subject[1].removeprefix(b'issuer=') or b'O=SalfaNet,' not in subject[0]:
        raise ValueError('هذه ليست شهادة المثبت الافتراضية. لم تتغير الإعدادات.')
    run('nginx', '-t')
    with tempfile.TemporaryDirectory(dir=STATE) as tmp:
        stage = Path(tmp)
        data = generate(stage, address)
        new = ((stage/'leaf.crt').read_bytes(), (stage/'leaf.key').read_bytes())
        saved = stage/'previous'
        saved.mkdir(mode=0o700)
        for name, contents in zip(['crt', 'key', 'new.crt', 'new.key'], previous+new):
            write(saved/name, contents, 0o600)
        saved.rename(backup)
        try:
            replace_pair(*new)
            verify_listener(address, data)
            write(public, json.dumps(data).encode(), 0o644)
        except BaseException:
            replace_pair(*previous)
            public.unlink(missing_ok=True)
            shutil.rmtree(backup)
            raise
    print(data['origin'], pin(data))


if __name__ == '__main__':
    args = sys.argv[1:]
    if os.geteuid() or not (args in [['pin'], ['rollback']] or len(args) == 2 and args[0] == 'install'):
        sys.exit('sudo python3 -I scripts/mobile-local-tls.py install IP | pin | rollback')
    os.environ.clear()
    os.environ['PATH'] = '/usr/sbin:/usr/bin:/sbin:/bin'
    os.umask(0o077)
    try:
        STATE.mkdir(exist_ok=True)
        if STATE.is_symlink() or STATE.stat().st_uid or STATE.stat().st_mode & 0o022:
            sys.exit('تحقق من صلاحيات مجلد الربط.')
        STATE.chmod(0o755)
        with (STATE/'lock').open('a') as lock:
            fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            switch(*args)
    except (OSError, subprocess.SubprocessError, KeyError, ValueError) as error:
        if type(error) is ValueError:
            sys.exit(str(error))
        sys.exit('تعذر التحقق من Nginx أو الشهادة. افحص الخدمة والنسخة الاحتياطية قبل إعادة المحاولة.')
