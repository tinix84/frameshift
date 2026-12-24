// Click through every feature in a real browser, on a made-up library that is deleted afterwards.
// Usage: npm test. Set PYTHON if the package is installed in another interpreter, SHOTS to keep screenshots.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'annotator-'));
const library = path.join(work, 'library');
const dir = path.join(library, 'annotations');
const shots = process.env.SHOTS || work;
fs.mkdirSync(path.join(library, 'raw/assets'), { recursive: true });
fs.writeFileSync(
  path.join(library, 'raw/assets/abc_MD5.png'),
  Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64',
  ),
);
fs.writeFileSync(
  path.join(library, 'raw/Converter.md'),
  `---
source: test
---
# Buck converter

Dead time prevents shoot-through in the [[Gate drivers|gate driver]] stage.

![[abc_MD5.png]]

![web](https://example.com/x.png)

<script>window.hacked = 1</script>

## Losses

Switching losses rise with frequency.

## Cooling

The heatsink sets the thermal limits of the design.
`,
);
fs.writeFileSync(path.join(library, 'raw/Second.md'), '# Second\n\nOther text.\n');

const server = spawn(
  process.env.PYTHON || 'python',
  ['-u', '-m', 'frameshift_annotator.server', '--library', library, '--port', '0', '--no-browser'],
  {
    env: { ...process.env, FRAMESHIFT_ANNOTATOR_SETTINGS: path.join(work, 'settings.json') },
    stdio: ['ignore', 'pipe', 'inherit'],
  },
);
const url = await new Promise((resolve, reject) => {
  let out = '';
  server.stdout.on('data', (data) => {
    out += data;
    const found = /http:\S+/.exec(out);
    if (found) resolve(found[0]);
  });
  server.on('error', reject);
  server.on('exit', (code) => reject(new Error(`The server stopped with code ${code}.`)));
});
process.on('exit', () => {
  server.kill();
  fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
});

const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : []);
let failed = 0;
const ok = (name, good, info = '') => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : info);
};
const browser = await chromium.launch();
const ctx = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const p = await ctx.newPage(),
  errors = [];
let dialogs = [];
p.on('pageerror', (e) => errors.push(e.message));
p.on('console', (m) => {
  if (m.type() === 'error') errors.push(m.text());
});
p.on('dialog', (d) => {
  dialogs.push(d.message());
  d.accept();
});
const outside = [];
p.on('request', (r) => {
  if (!r.url().startsWith(new URL(url).origin)) outside.push(r.url());
});
const status = () => p.textContent('#status');
const saved = (t) =>
  p.waitForFunction((t) => document.getElementById('status').textContent.startsWith(t), t, {
    polling: 50,
    timeout: 5000,
  });
const settle = () => p.waitForTimeout(250);
const drag = async (from, to) => {
  // from the start of one text to the end of another
  const q = await p.evaluate(
    ([from, to]) => {
      const find = (s) => {
        const w = document.createTreeWalker(document.getElementById('content'), 4);
        for (let n = w.nextNode(); n; n = w.nextNode()) {
          const i = n.data.indexOf(s);
          if (i >= 0) return [n, i];
        }
      };
      const rect = (n, i) => {
        const r = document.createRange();
        r.setStart(n, i);
        r.setEnd(n, i + 1);
        return r.getBoundingClientRect();
      };
      const [a, i] = find(from),
        [b, j] = find(to),
        s = rect(a, i),
        e = rect(b, j + to.length - 1);
      return [s.left + 0.5, s.top + s.height / 2, e.right - 0.5, e.top + e.height / 2];
    },
    [from, to],
  );
  await p.mouse.move(q[0], q[1]);
  await p.mouse.down();
  await p.mouse.move((q[0] + q[2]) / 2, (q[1] + q[3]) / 2, { steps: 3 });
  await p.mouse.move(q[2], q[3], { steps: 3 });
  await p.mouse.up();
};
const painted = (name) =>
  p.evaluate((n) => [...CSS.highlights.get(n)].map((r) => r.toString()).join('|'), name);
const only = () => {
  const f = files();
  return fs.readFileSync(path.join(dir, f[0]), 'utf8');
};

await p.goto(url);
await p.waitForFunction(() => window.ready, null, { polling: 50 });
ok('address no longer shows the token', !p.url().includes('token'));
await p.fill('#search', 'conv');
ok('search narrows the list', (await p.$$('.file')).length === 1);
await p.fill('#search', '');
await p.click('.file:has-text("Converter")');
const opened = Date.now();
const shown = await p
  .waitForFunction(() => document.querySelector('#content img')?.naturalWidth > 0, null, {
    polling: 50,
    timeout: 10000,
  })
  .then(() => true)
  .catch(() => false);
ok('local image is shown', shown);
console.log(`     after ${Date.now() - opened} ms`);
ok(
  'web image is not loaded',
  (await p.evaluate(() => !!document.querySelector('.missing[data-label^="Web image"]'))) && !outside.length,
  outside,
);
ok('link text is shown without brackets', (await p.textContent('.wikilink')) === 'gate driver');
ok('script in the source does not run', await p.evaluate(() => !window.hacked));

await drag('Dead time', 'shoot-through');
await p.click('#add');
await p.fill('#new-comment', 'Check for SiC');
await p.click('.card.new .main');
await saved('Saved.');
ok('one file is written', files().length === 1, files());
ok('comment is in the file', only().includes('Check for SiC'));
ok('highlight is painted', (await painted('active')).startsWith('Dead time'), await painted('active'));
const deep = p.url();
await p.reload();
await settle();
ok(
  'reload reopens the highlight',
  (await painted('active')).startsWith('Dead time') &&
    (await p.textContent('.card .comment')) === 'Check for SiC',
);
await p.screenshot({ path: shots + '/light.png' });

await p.click('.card button:has-text("Edit")');
await p.fill('.card textarea', 'Checked: 100 ns');
await p.selectOption('.card select', 'questioning');
await p.keyboard.press('Tab');
await p.click('.card .main');
await saved('Saved.');
ok('edit is saved', only().includes('Checked: 100 ns') && !only().includes('Check for SiC'));
ok('question has its own color', (await painted('question')).startsWith('Dead time'));

// another PC changes the same comment while it is being edited here
await p.click('.card button:has-text("Edit")');
await p.fill('.card textarea', 'my unsaved words');
const file = path.join(dir, files()[0]);
fs.writeFileSync(file, only().replace('Checked: 100 ns', 'from the other PC'));
await p.click('.card .main');
await settle();
ok('a comment changed elsewhere is not overwritten', only().includes('from the other PC'), await status());
ok('unsaved words stay in the box', (await p.inputValue('.card textarea')) === 'my unsaved words');
ok('the other version is shown', (await p.textContent('.card')).includes('from the other PC'));
await p.click('.card .main');
await saved('Saved.');
ok('saving again works', only().includes('my unsaved words'));

// OneDrive leaves a second copy
fs.writeFileSync(
  file.replace(/\.md$/, '-OTHERPC.md'),
  only().replace('my unsaved words', 'words from PC two'),
);
await p.reload();
await settle();
ok('both versions are offered', (await p.$$('.version')).length === 2);
await p.screenshot({ path: shots + '/conflict.png' });
await p.click('.version:has-text("words from PC two") button');
await saved('Kept');
ok('one version remains', files().length === 1 && only().includes('words from PC two'), files());
ok(
  'the other is in .trash',
  fs
    .readdirSync(dir + '/.trash')
    .some((f) => fs.readFileSync(`${dir}/.trash/${f}`, 'utf8').includes('my unsaved words')),
);

await drag('Switching losses', 'thermal limits');
await p.click('#add');
await p.click('.card.new .main');
await saved('Saved.');
const split = fs.readFileSync(
  path.join(
    dir,
    files().find(
      (f) => !file.endsWith(f) && fs.readFileSync(path.join(dir, f), 'utf8').includes('Switching losses'),
    ),
  ),
  'utf8',
);
ok('a highlight across a heading has two passages', (split.match(/"evidence":/g) || []).length === 2, split);
ok(
  'both parts are painted',
  (await painted('active')).includes('Switching losses') &&
    (await painted('active')).includes('thermal limits'),
);
await p.click('.card.on button:has-text("Delete")');
await saved('Deleted');
ok(
  'delete keeps a copy in .trash',
  files().length === 1 &&
    fs.readdirSync(dir + '/.trash').some((f) => fs.readFileSync(`${dir}/.trash/${f}`, 'utf8') === split),
);

// the source changes on disk
const src = path.join(library, 'raw/Converter.md'),
  was = fs.readFileSync(src, 'utf8');
fs.writeFileSync(src, was.replace('prevents shoot-through', 'avoids shoot-through'));
await p.reload();
await settle();
ok(
  'changed text is reported',
  (await p.textContent('.card')).includes('The source text changed'),
  await p.textContent('.card'),
);
await p.screenshot({ path: shots + '/changed.png' });
await p.click('text=Use the marked place');
await saved('Place confirmed');
ok('confirmed place is stored', only().includes('avoids shoot-through'));
fs.writeFileSync(src, was.replace(/Dead time[^\n]*/, 'Nothing here.'));
await p.reload();
await settle();
ok('lost text is reported', (await p.textContent('.card')).includes('Passage not found'));
fs.writeFileSync(src, was.replace('prevents shoot-through', 'avoids shoot-through'));
fs.renameSync(src, path.join(library, 'raw/Renamed.md'));
await p.goto(url);
await settle();
ok('renamed file is reported', (await p.textContent('#missing')).includes('Source file not found'));
await p.click('#missing button');
await saved('Annotation moved');
ok(
  'annotation follows the renamed file',
  only().includes('raw/Renamed.md') && (await painted('active')).startsWith('Dead time'),
);
fs.writeFileSync(path.join(dir, 'bad.md'), 'not an annotation');
await p.reload();
await settle();
ok('unreadable file is reported', (await p.textContent('#missing')).includes('bad.md'));
fs.rmSync(path.join(dir, 'bad.md'));

await p.reload();
await settle();
await drag('Dead time', 'shoot-through');
await p.keyboard.press('a');
await p.fill('#new-comment', 'draft');
dialogs = [];
await p.click('.file:has-text("Second")');
await settle();
ok('leaving with an unsaved comment asks first', dialogs.length === 1, dialogs);
const again = deep.replace(encodeURIComponent('raw/Converter.md'), encodeURIComponent('raw/Renamed.md'));
const q = await ctx.newPage();
await q.goto(again);
await q.waitForTimeout(500);
ok(
  'a copied link opens the highlight',
  (await q.evaluate(() => [...CSS.highlights.get('active')].join(''))).startsWith('Dead time'),
);
await q.emulateMedia({ colorScheme: 'dark' });
await q.screenshot({ path: shots + '/dark.png' });
ok('no page errors', errors.filter((e) => !/409|404/.test(e)).length === 0, errors);
await browser.close();
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
