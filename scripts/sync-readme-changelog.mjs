import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const startMarker = '<!-- AUTO-CHANGELOG:START -->';
const endMarker = '<!-- AUTO-CHANGELOG:END -->';
// The imported changelog retains the previous project's history from this
// version onward. Keep it in CHANGELOG.md but do not present it as Radius2.
const historicalHeading = '## [5.55.0] - 2026-12-13';

export function renderEntries(changelogText) {
  const normalized = changelogText.replace(/\r\n/g, '\n');
  const boundary = normalized.indexOf('\n' + historicalHeading + '\n');
  const current = boundary < 0 ? normalized : normalized.slice(0, boundary);
  const sections = current.split(/\n(?=## \[)/).filter(s => s.startsWith('## ['));
  const entries = sections.slice(0, 5).map(section => {
    const [header, ...body] = section.split('\n---\n')[0].trim().split('\n');
    return header.replace(/^## /, '### ') + '\n\n' + body.join('\n').trim();
  });
  if (!entries.length) throw new Error('No version entries found in CHANGELOG.md');
  return entries.join('\n\n');
}

export function updateReadme(readmeText, renderedEntries) {
  const start = readmeText.indexOf(startMarker);
  const end = readmeText.indexOf(endMarker);
  if (start < 0 || end < start || readmeText.indexOf(startMarker, start + startMarker.length) !== -1 ||
      readmeText.indexOf(endMarker, end + endMarker.length) !== -1) {
    throw new Error('README requires exactly one ordered AUTO-CHANGELOG marker pair');
  }
  const eol = readmeText.includes('\r\n') ? '\r\n' : '\n';
  const block = [startMarker, '', renderedEntries, '', endMarker].join('\n').replace(/\n/g, eol);
  return readmeText.slice(0, start) + block + readmeText.slice(end + endMarker.length);
}

function main() {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) throw new Error('Usage: sync-readme-changelog.mjs [--check]');
  const root = process.cwd();
  const readmePath = resolve(root, 'README.md');
  const readme = readFileSync(readmePath, 'utf8');
  const next = updateReadme(readme, renderEntries(readFileSync(resolve(root, 'CHANGELOG.md'), 'utf8')));
  if (next === readme) {
    console.log('README.md already up to date');
  } else if (args[0] === '--check') {
    console.error('README changelog differs. Run node scripts/sync-readme-changelog.mjs and commit the result through a PR.');
    process.exitCode = 1;
  } else {
    writeFileSync(readmePath, next, 'utf8');
    console.log('README.md updated from CHANGELOG.md');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
