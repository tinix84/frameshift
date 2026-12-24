// Collect the licences of every package that ends up in the built page.
import fs from 'node:fs';
import path from 'node:path';

const lock = JSON.parse(fs.readFileSync('package-lock.json', 'utf8'));
const parts = [];
for (const [dir, info] of Object.entries(lock.packages).sort(([a], [b]) => (a < b ? -1 : 1))) {
  if (!dir || info.dev || info.optional) continue;
  const file = fs.readdirSync(dir).find((name) => /^licen[cs]e/i.test(name));
  const text = file
    ? fs.readFileSync(path.join(dir, file), 'utf8').replace(/\r\n/g, '\n').trim()
    : `Licence: ${info.license}`;
  parts.push(`${dir.replace(/^.*node_modules\//, '')} ${info.version}\n\n${text}`);
}
fs.writeFileSync('frameshift_annotator/type/artifact-type/NOTICES.txt', parts.join('\n\n---\n\n') + '\n');
