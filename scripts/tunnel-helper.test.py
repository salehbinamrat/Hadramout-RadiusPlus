"""Offline service contract. No external state, credentials or service changes."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

path = Path(__file__).resolve().parents[1] / 'frontend/vps-install/hadramout-tunnel.py'
spec = importlib.util.spec_from_file_location('tunnel', path)
t = importlib.util.module_from_spec(spec)
spec.loader.exec_module(t)


class TunnelTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        root = Path(tmp.name)
        local = patch.multiple(t, LOCAL=root/'agent', PACKAGED=root/'package',
                               TOKEN=root/'token', UNIT=root/'cloudflared.service', SITE=root/'site')
        local.start()
        self.addCleanup(local.stop)
        # Local CI users are not root. Ownership is tested separately on Debian.
        check = patch.object(t, 'trusted')
        check.start()
        self.addCleanup(check.stop)
        self.calls = []

    def runner(self, *args, **kwargs):
        self.calls.append(args)
        if args[1] == 'show':
            return b'not-found'
        return b'--token-file'

    def test_restricted(self):
        with patch.object(t, 'run', self.runner):
            for data in [{'action': 'start', 'unit':'other'}, {'action': 'start other'},
                         {'action':'install','url':'http://localhost'}, {'action':'save_token','token':'one\ntwo'},
                         {'action':'switch_nginx_port','port':'443'}]:
                with self.assertRaises(ValueError):
                    t.dispatch(data)
            self.assertEqual([], self.calls)
            with self.assertRaises(ValueError):
                t.install()
            self.assertFalse(t.LOCAL.exists())

    def test_protected_token(self):
        value = 'Q' * 128
        with patch.object(t, 'run', self.runner):
            t.dispatch({'action':'save_token','token':value})
            t.dispatch({'action':'install_service','token':''})
            self.assertEqual(t.TOKEN.stat().st_mode & 0o777, 0o600)
            self.assertNotIn(value, repr(self.calls) + t.UNIT.read_text())
            self.assertIn('--token-file %d/tunnel', t.UNIT.read_text())
            with self.assertRaises(ValueError):
                t.enroll('D' * 128)
            self.assertEqual(value,t.TOKEN.read_text())

    def test_failed_enable_and_nginx_recover(self):
        def fail(*args):
            if args[1] in ('enable', 'reload'):
                raise RuntimeError()
            return self.runner(*args)
        with patch.object(t, 'run', fail):
            t.TOKEN.write_text('A' * 80)
            with self.assertRaises(RuntimeError):
                t.enroll('B' * 80)
            self.assertFalse(t.UNIT.exists())
            self.assertEqual('A'*80,t.TOKEN.read_text())
            t.SITE.write_text('listen 80;\nlisten 443 ssl;\n')
            with self.assertRaises(RuntimeError):
                t.change_port('8080')
            self.assertEqual('listen 80;\nlisten 443 ssl;\n', t.SITE.read_text())


if __name__ == '__main__':
    unittest.main()
