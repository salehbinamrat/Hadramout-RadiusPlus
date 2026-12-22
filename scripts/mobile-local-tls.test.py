"""Isolated certificates, sockets and files. No host service or LAN changes."""
import importlib.util
import json
from pathlib import Path
import ssl
import subprocess
import tempfile
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location('tls', Path(__file__).with_name('mobile-local-tls.py'))
tls = importlib.util.module_from_spec(spec)
spec.loader.exec_module(tls)
ADDRESS = '10.0.3.39'


class MobileTLS(unittest.TestCase):
    def setUp(self):
        d = tempfile.TemporaryDirectory()
        self.addCleanup(d.cleanup)
        self.root = Path(d.name)
        tls.STATE = self.root
        tls.KEY = self.root/'key'
        tls.CERT = self.root/'cert'

    def test_server_and_qr(self):
        data = tls.generate(self.root, ADDRESS)
        self.assertFalse((self.root/'ca.key').exists())
        self.assertEqual(len(tls.pin(data)), 16)
        self.assertNotEqual(tls.pin(data), tls.pin(dict(data, origin='https://10.0.3.40')))
        cert = self.root/'leaf.crt'
        payload = self.root/'data'
        payload.write_text(json.dumps(data))
        script = """
        import {readFileSync} from 'node:fs'
        import assert from 'node:assert/strict'
        import {checkedLocalPairing} from './backend/src/server/network/mobile-pairing.ts'
        import {mobilePairingPayload} from './backend/src/lib/mobile-connection.ts'
        import QR from './backend/node_modules/qrcode/lib/index.js'
        const config=readFileSync(process.argv[1],'utf8'), cert=readFileSync(process.argv[2],'utf8')
        const {origin,localCa}=JSON.parse(config)
        const qr=checkedLocalPairing(mobilePairingPayload(origin),config,cert)
        assert.equal(JSON.parse(qr).localCa,localCa)
        assert.ok(qr.length<2048)
        for(const [role,path] of Object.entries({admin:'/admin/login',technician:'/technician/login',
            collector:'/collector/login',agent:'/agent',customer:'/customer/login'})){
          const link=origin.replace('https:', 'http:')+path
          const appQR=checkedLocalPairing(mobilePairingPayload(link,role),config,cert)
          assert.deepEqual(JSON.parse(appQR),{...JSON.parse(qr),role})
          assert.ok(appQR.length<2048)
          assert.ok((await QR.toDataURL(appQR,{margin:4,width:650})).startsWith('data:image/png'))
        }
        assert.ok((await QR.toDataURL(qr,{margin:4,width:650})).startsWith('data:image/png'))
        for(const addr of ['https://10.0.3.40','https://example.org','https://127.0.0.1']){
          assert.throws(()=>checkedLocalPairing(mobilePairingPayload(addr),config,cert))
          assert.throws(()=>checkedLocalPairing(mobilePairingPayload(addr),JSON.stringify({origin:addr,localCa}),cert))
        }
        """
        subprocess.run(['node', '--experimental-strip-types', '--input-type=module', '-e', script,
                        payload, cert], check=True, cwd=Path(__file__).resolve().parents[1])
        server = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        server.load_cert_chain(cert, self.root/'leaf.key')

        def handshake(address, trust):
            client = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
            if trust:
                client.load_verify_locations(cafile=str(self.root/'ca'))
            left, right = ssl.MemoryBIO(), ssl.MemoryBIO()
            session = client.wrap_bio(left, right, server_hostname=address)
            peer = server.wrap_bio(right, left, server_side=True)
            for _ in range(10):
                try:
                    session.do_handshake()
                    return
                except ssl.SSLWantReadError:
                    try:
                        peer.do_handshake()
                    except ssl.SSLWantReadError:
                        pass
            self.fail('handshake did not complete')

        handshake(ADDRESS, True)
        with self.assertRaises(ssl.SSLCertVerificationError):
            handshake('10.0.3.40', True)
        with self.assertRaises(ssl.SSLCertVerificationError):
            handshake(ADDRESS, False)

    def test_restore(self):
        original = tls.run
        original('openssl', 'req', '-x509', '-nodes', '-newkey', 'rsa:2048', '-keyout', tls.KEY,
                 '-out', tls.CERT, '-subj', '/CN=localhost/O=SalfaNet/C=ID')
        before = (tls.KEY.read_bytes(), tls.CERT.read_bytes())

        def fake(*args, **options):
            if args[0] == 'openssl':
                return original(*args, **options)
            if args[0] == 'ip':
                return json.dumps([{'addr_info': [{'local': ADDRESS}]}])
            self.assertIn(args, [('nginx', '-t'), ('systemctl', 'reload', 'nginx')])
        with patch.object(tls, 'run', fake), patch.object(tls, 'verify_listener') as probe:
            probe.side_effect = OSError()
            with self.assertRaises(OSError):
                tls.switch('install', ADDRESS)
            self.assertEqual(before, (tls.KEY.read_bytes(), tls.CERT.read_bytes()))
            self.assertFalse((self.root/'pairing.json').exists())
            probe.side_effect = None
            tls.switch('install', ADDRESS)
            self.assertNotEqual(before, (tls.KEY.read_bytes(), tls.CERT.read_bytes()))
            with self.assertRaises(ValueError):
                tls.switch('install', ADDRESS)
            tls.switch('rollback')
            self.assertEqual(before, (tls.KEY.read_bytes(), tls.CERT.read_bytes()))
            self.assertFalse((self.root/'pairing.json').exists())


if __name__ == '__main__':
    unittest.main()
