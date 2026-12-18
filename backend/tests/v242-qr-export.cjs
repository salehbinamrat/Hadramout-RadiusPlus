// Optional local integration: decode the QR from the PDF pixels, not the embedded HTML image.
// Requires Poppler pdftoppm plus jsqr and pngjs in the test tooling environment.
const assert = require('node:assert/strict');
const {execFileSync} = require('node:child_process');
const {readFileSync} = require('node:fs');
const {isAbsolute, join} = require('node:path');
const decode = require('jsqr');
const {PNG} = require('pngjs');
const directory=process.env.V24_PRINT_DIR;
assert.ok(directory && isAbsolute(directory));
const mode=process.env.V24_PRINT_MODE || 'same';
const patterns={same:/^(v24_[a-f0-9]{8}_c):\1$/,different:/^print_[a-f0-9]{8}:p_[a-f0-9]{8}$/,username_only:/^print_[a-f0-9]{8}$/};
assert.ok(Object.hasOwn(patterns,mode));
for(const paper of ['a4','58','80']) {
  const path=join(directory,paper);
  const html=readFileSync(path+'.html','utf8');
  const expected=[...html.matchAll(/data:image\/png;base64,([A-Za-z0-9+/=]+)/g)]
    .map(m=>PNG.sync.read(Buffer.from(m[1],'base64')))
    .map(p=>decode(p.data,p.width,p.height)).find(Boolean);
  assert.ok(expected && patterns[mode].test(expected.data));
  const rendered=execFileSync('pdftoppm',['-singlefile','-r','203','-png',path+'.pdf'],{maxBuffer:32*1024*1024,timeout:30000});
  const p=PNG.sync.read(rendered);
  const result=decode(p.data,p.width,p.height);
  assert.ok(result && result.data===expected.data, 'QR differs or is unreadable in '+paper);
  console.log(mode+' '+paper+' PDF at 203 dpi: decoded QR matches the original fixture');
}
