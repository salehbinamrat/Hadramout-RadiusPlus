import { test } from 'node:test'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

test('archive planner preserves latest two and recent pairs, stops on mismatch or pending journal',()=>{
  const script=fileURLToPath(new URL('archive-update-history.py', import.meta.url))
  execFileSync('python3',['-I','-B','-c',`
from pathlib import Path
import tempfile, runpy, hashlib, sys
plan=runpy.run_path(sys.argv[1])
with tempfile.TemporaryDirectory() as directory:
  root=Path(directory)
  sha='a'*40
  candidates=plan['candidates']
  for n in range(4):
    name=sha+'-'+str(1700000000+n*1000000)
    backup=root/('backup-'+name)
    backup.mkdir()
    (root/('.hadramout-previous-'+name)).mkdir()
    for file,sums in [('database.sql','database.sha256'),('files.tar','files.sha256'),('recovery-point','metadata.sha256'),('migrations-v24.json','metadata.sha256')]:
      value=('installed='+sha).encode()
      (backup/file).write_bytes(value)
      with (backup/sums).open('a') as f:
        print(hashlib.sha256(value).hexdigest()+'  '+file,file=f)
    (backup/'database-restored-tables').write_text('163')
  assert len(list(candidates(root,root,1708000000)))==2
  assert len(list(candidates(root,root,1703000000)))==1
  from unittest.mock import patch
  import tarfile
  idle=plan['idle']
  archive=root/'archive'
  archive.mkdir()
  idle.__globals__.update(STATE=root,PRIVATE=root,ARCHIVE=archive)
  (root/'status.json').write_text('{"phase":"done"}')
  pair=next(candidates(root,root,1708000000))
  (pair[1]/'build').write_bytes(b'code')
  with patch('os.path.ismount',return_value=True), patch('shutil.rmtree') as prune:
    plan['archive_pair'](*pair)
    assert prune.call_count==2
    with tarfile.open(archive/(pair[0].name+'.tar')) as tar:
      for source in [pair[1]/'build',pair[0]/'database.sql']:
        assert tar.extractfile(str(source)[1:]).read()==source.read_bytes()
    try: plan['archive_pair'](*pair)
    except SystemExit: pass
    else: raise AssertionError('overwrote existing archive')
    assert prune.call_count==2
  (backup/'database.sql').write_bytes(b'bad')
  try: list(candidates(root,root,1708000000))
  except SystemExit: pass
  else: raise AssertionError('accepted corrupt backup')
  idle()
  (root/'swap.journal').touch()
  try: idle()
  except SystemExit: pass
  else: raise AssertionError('ignored active journal')
`,script])
})
