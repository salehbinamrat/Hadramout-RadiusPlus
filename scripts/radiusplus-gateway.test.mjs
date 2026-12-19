import test from 'node:test';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {inspectReport,planGateway,defaults} from '../frontend/src/lib/cloud-gateway.ts';
const tool=fileURLToPath(new URL('./radiusplus-gateway.py',import.meta.url));
function run(...args){
  const child=spawnSync('python3',['-I','-B',...args],{encoding:'utf8',timeout:8000});
  assert.equal(child.error,undefined);
  return child;
}
test('read-only Linux gateway checker and dashboard agree on private tunnel status',()=>{
  const output=run('-c',String.raw`
import sys,runpy,json
check=runpy.run_path(sys.argv[1])["check"]
calls=[]
samples={"listen-port":"51820","allowed-ips":"row-one\t10.242.31.2/32\nrow-two\t10.242.31.3/32 192.168.71.1/32",
         "latest-handshakes":"row-two\t0\nrow-one\t1776999990","transfer":"row-two\t0\t0\nrow-one\t99\t37"}
def read(*args):
    calls.append(args)
    if args==("ip","-j","-4","address","show","dev","hrwg"):
        return json.dumps([{"ifname":"hrwg","flags":["UP"],"addr_info":[{"local":"10.242.31.1","prefixlen":32}]}])
    assert args[:3]==("wg","show","hrwg") and len(args)==4 and args[3] in samples
    return samples[args[3]]
check.__globals__.update(read=read,forwarding=lambda:True)
check.__globals__["time"].time=lambda:1777000000
print(json.dumps(check("hrwg")))
assert len(calls)==5
for field,value in [("allowed-ips","row-one 0.0.0.0/0\nrow-two 10.1.1.1/32"),("transfer","row-one 0 0"),("latest-handshakes","row-one 1\nrow-two 1777000001")]:
    old=samples[field]
    samples[field]=value
    try: check("hrwg")
    except ValueError: pass
    else: raise AssertionError()
    samples[field]=old
`,tool);
  assert.equal(output.status,0,output.stderr);
  assert.doesNotMatch(output.stdout,/row-one|row-two|key|endpoint/i);
  const devices=planGateway({...defaults,host:'9.9.9.9',sites:[{kind:'relay',slot:'3',nas:'192.168.71.1'}]});
  const status=inspectReport(output.stdout,devices,1777000001);
  assert.equal(status.active,1);assert.equal(status.recent,1);
  assert.equal(status.missing,0);assert.equal(status.healthy,false);
});
test('malformed interface never produces a status report',()=>{
  const child=run(tool,'check','../../bad');
  assert.equal(child.status,1);
  assert.equal(child.stdout,'');
  assert.doesNotMatch(child.stderr,/Traceback|bad/);
});
