"""Run with python3 -B scripts/nas-sync.test.py, never contacts a real service."""
import importlib.util
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
from contextlib import nullcontext

path = Path(__file__).resolve().parents[1] / 'frontend/vps-install/hadramout-nas-sync.py'
spec = importlib.util.spec_from_file_location('nas_sync', path)
sync = importlib.util.module_from_spec(spec)
spec.loader.exec_module(sync)


def snapshot(address='192.0.2.3', secret='lab#1'):
    return dict(requireMessageAuthenticator='auto', limitProxyState='auto',
                clients=[dict(address=address, secret=secret)])


class NasSync(unittest.TestCase):
    def test_reject_malformed_and_ambiguous(self):
        for data in [snapshot('127.0.0.1'), snapshot('0.0.0.0/0'), snapshot('::1'),
                     snapshot(secret='abc\n}'), snapshot(secret='{ENV}'), snapshot(secret='bad"'),
                     dict(snapshot(), clients=snapshot()['clients'] * 2),
                     dict(snapshot(), limitProxyState='other')]:
            with self.assertRaises(ValueError):
                sync.render(data)

    def test_apply_remove_and_rollback(self):
        with tempfile.TemporaryDirectory() as tmp, patch.object(sync, 'as_radius', nullcontext), \
                patch.object(sync, 'validate_config') as check, patch.object(sync, 'restart') as restart:
            sync.BASE = Path(tmp)
            sync.MARKER = Path(tmp) / 'pending'
            sync.FILE = Path(tmp) / 'nas.conf'
            (sync.BASE / 'clients.conf').write_text('$INCLUDE clients.d/\n')
            sync.FILE.write_text(sync.HEADER + '\n')
            self.assertEqual(sync.apply(snapshot()), 'applied')
            before = sync.FILE.read_bytes()
            self.assertEqual(sync.apply(snapshot()), 'unchanged')
            restart.assert_called_once()
            check.side_effect = ValueError('bad config')
            with self.assertRaises(ValueError):
                sync.apply(snapshot('192.0.2.4'))
            self.assertEqual(sync.FILE.read_bytes(), before)
            restart.assert_called_once()
            check.side_effect = None
            restart.side_effect = [ValueError(), None, None]
            with self.assertRaises(ValueError):
                sync.apply(snapshot('192.0.2.4'))
            self.assertEqual(sync.FILE.read_bytes(), before)
            self.assertEqual(sync.apply(dict(snapshot(), clients=[])), 'applied')
            self.assertNotIn(b'client nas_', sync.FILE.read_bytes())
            self.assertEqual(sync.FILE.stat().st_mode & 0o777, 0o640)


if __name__ == '__main__':
    unittest.main()
