// Run from this repository with the backend dependencies installed (Node 24).
import {writeFile, readFile} from 'node:fs/promises';
import {hadramoutAppIcon} from '../../backend/src/lib/hadramout-app-icon.ts';

const apps = ['admin', 'agent', 'collector', 'customer', 'technician'];
const sizes = {mdpi:48, hdpi:72, xhdpi:96, xxhdpi:144, xxxhdpi:192};
async function render(path, size, foreground = false) {
  const png = await hadramoutAppIcon(size, foreground);
  for (const app of apps) {
    const target = new URL(`../${app}_app/${path}`, import.meta.url);
    if (process.argv.includes('--check')) {
      if (!png.equals(await readFile(target))) throw new Error(`Stale launcher: ${target.pathname}`);
    } else {
      await writeFile(target,png);
    }
  }
}
await render('assets/icon/icon.png',1024);
await render('assets/icon/icon_foreground.png',1024,true);
for (const [density,size] of Object.entries(sizes)) {
  const res = 'android/app/src/main/res';
  await render(`${res}/mipmap-${density}/ic_launcher.png`, size);
  await render(`${res}/drawable-${density}/ic_launcher_foreground.png`, size * 108 / 48, true);
}
