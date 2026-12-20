import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const workflow = readFileSync(new URL('../../.github/workflows/build-apk.yml',import.meta.url),'utf8');
for (const role of ['admin','agent','customer','technician','collector']) {
  test(role + ' uses Hadramout for the signed downloads and both Android launcher formats', () => {
    const root = new URL('../'+role+'_app/',import.meta.url);
    const read = path => readFileSync(new URL(path,root));
    const res = 'android/app/src/main/res/';
    assert.ok(workflow.includes('artifact: hadramout-'+role+'\n'));
    assert.match(read('pubspec.yaml').toString(), /- assets\/icon\/icon.png/);
    assert.match(read('android/app/src/main/AndroidManifest.xml').toString(), /android:icon="@mipmap\/ic_launcher"/);
    assert.match(read(res+'mipmap-anydpi-v26/ic_launcher.xml').toString(), /@drawable\/ic_launcher_foreground/);
    function check(path, size) {
      const png = read(path);
      assert.equal(png.subarray(1,4).toString(), 'PNG');
      assert.equal(png.readUInt32BE(16), size);
      assert.equal(png.readUInt32BE(20), size);
      assert.deepEqual(png, readFileSync(new URL('../agent_app/'+path,import.meta.url)));
    }
    check('assets/icon/icon.png',1024);
    check('assets/icon/icon_foreground.png',1024);
    for (const [density, size] of Object.entries({mdpi:48,hdpi:72,xhdpi:96,xxhdpi:144,xxxhdpi:192})) {
      check(res+'mipmap-'+density+'/ic_launcher.png',size);
      check(res+'drawable-'+density+'/ic_launcher_foreground.png',size*108/48);
    }
  });
}
