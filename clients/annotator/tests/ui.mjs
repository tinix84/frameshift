// Click through every feature in a real browser: two PCs, each with its own Open Artifacts, on one made-up library.
// Usage: npm test. Set PYTHON if the package is installed in another interpreter, SHOTS to keep screenshots.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { pageFrame, shellFrame, startAgent, startPC } from './host.mjs';

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'annotator-'));
const library = path.join(work, 'library');
const dir = path.join(library, 'annotations');
const src = path.join(library, 'raw/Converter.md');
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
  src,
  `---
title: "Converter notes"
source: "https://www.example.com/buck"
published: 2026-01-02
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
const original = fs.readFileSync(src);

const files = () => (fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.md')) : []);
const texts = () => files().map((f) => fs.readFileSync(path.join(dir, f), 'utf8'));
const has = (words) => texts().some((t) => t.includes(words));
let failed = 0;
const ok = (name, good, info = '') => {
  if (!good) failed++;
  console.log(good ? 'ok  ' : 'FAIL', name, good ? '' : info);
};
/** Wait for something to become true, then report it. */
const soon = async (name, test, info = () => '') => {
  const end = Date.now() + 8000;
  let good = false;
  while (!(good = await Promise.resolve(test()).catch(() => false)) && Date.now() < end)
    await new Promise((r) => setTimeout(r, 50));
  ok(name, good, good ? '' : await info());
};

const pcs = await Promise.all(['a', 'b'].map((name) => startPC(library, path.join(work, name))));
const browser = await chromium.launch();
const errors = [],
  outside = [];

class View {
  static async open(pc, options = {}) {
    const v = new View();
    v.pc = pc;
    v.p = await browser.newPage({ viewport: { width: 1400, height: 900 }, ...options });
    v.p.setDefaultTimeout(8000);
    v.p.on('pageerror', (e) => errors.push(e.message));
    v.p.on('request', (r) => {
      const { protocol, hostname } = new URL(r.url());
      if (/^http/.test(protocol) && hostname !== '127.0.0.1' && !hostname.endsWith('.localhost')) outside.push(r.url());
    });
    await v.p.goto(pc.url);
    v.f = await pageFrame(v.p);
    return v;
  }
  get shell() {
    return shellFrame(this.p);
  }
  async reload() {
    await this.p.reload();
    this.f = await pageFrame(this.p);
  }
  async at(x, y) {
    const box = await (await this.f.frameElement()).boundingBox();
    return [box.x + x, box.y + y];
  }
  /** Drag from the start of one text to the end of another. */
  async drag(from, to) {
    const q = await this.f.evaluate(
      ([from, to]) => {
        const find = (s) => {
          const w = document.createTreeWalker(document.getElementById('content'), 4);
          for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.includes(s)) return [n, n.data.indexOf(s)];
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
    await this.p.mouse.move(...(await this.at(q[0], q[1])));
    await this.p.mouse.down();
    await this.p.mouse.move(...(await this.at((q[0] + q[2]) / 2, (q[1] + q[3]) / 2)), { steps: 3 });
    await this.p.mouse.move(...(await this.at(q[2], q[3])), { steps: 3 });
    await this.p.mouse.up();
  }
  press(name) {
    return this.f.click(`#bubble button:has-text("${name}")`);
  }
  async write(words) {
    await this.shell.locator('textarea').waitFor();
    await this.p.keyboard.type(words);
    await this.p.keyboard.press('Control+Enter');
  }
  painted(kind) {
    return this.f.evaluate((k) => [...CSS.highlights.get(k)].map((r) => r.toString()).join('|'), kind);
  }
  async clickMark(kind) {
    const [x, y] = await this.f.evaluate((k) => {
      const r = [...CSS.highlights.get(k)][0].getClientRects()[0];
      return [r.left + 10, r.top + r.height / 2];
    }, kind);
    await this.p.mouse.click(...(await this.at(x, y)));
  }
  /** The person comes back to this window. */
  back() {
    return this.f.evaluate(() => window.dispatchEvent(new Event('focus')));
  }
  pins() {
    return this.shell.getByRole('button', { name: /^Comment: / }).count();
  }
  says(words) {
    return this.shell.getByText(words).first().isVisible();
  }
}

let [a, b] = await Promise.all(pcs.map((pc) => View.open(pc)));
await a.p.screenshot({ path: shots + '/list.png' });
await a.f.fill('#search', 'conv');
ok('search narrows the list', (await a.f.locator('#files li').count()) === 1);
await a.f.fill('#search', '');
for (const v of [a, b]) await v.f.click('#files button:has-text("Converter")');
await soon('local image is shown', () => a.f.evaluate(() => document.querySelector('#content img').naturalWidth > 0));
ok('web image is not loaded', (await a.f.locator('.missing[data-label^="Web image"]').count()) === 1);
ok('link text is shown without brackets', (await a.f.textContent('.wikilink')) === 'gate driver');
ok('script in the source does not run', await a.f.evaluate(() => !window.hacked));
ok('title, date and site come from the file', (await a.f.textContent('#title')) === 'Converter notes' && (await a.f.textContent('#about')) === '2026-01-02 · example.com');

// a comment
await a.drag('Dead time', 'shoot-through');
await a.press('Comment');
await a.write('Check for SiC');
await soon('the comment is one file in annotations', () => files().length === 1 && has('Check for SiC'));
ok('the file quotes the exact source text', has('> Dead time prevents shoot-through\n'), texts()[0]);
await soon('the text is marked', async () => (await a.painted('comment')) === 'Dead time prevents shoot-through');
await a.p.screenshot({ path: shots + '/comment.png' });
await a.reload();
await soon('a reload keeps the open file, the mark and the pin', async () => (await a.painted('comment')).startsWith('Dead time') && (await a.pins()) === 1);

// the other PC
await soon('the comment arrives on the other PC', async () => (await b.pins()) === 1 && (await b.painted('comment')).startsWith('Dead time'));
await b.clickMark('comment');
await soon('a click on the mark opens the comment', () => b.says('Check for SiC'));
await b.shell.getByRole('textbox', { name: 'Reply' }).click();
await b.write('Checked: 100 ns');
await soon('a reply is saved in the same file', () => files().length === 1 && has('Checked: 100 ns'));
await a.clickMark('comment');
await soon('the reply arrives on the first PC', async () => (await a.back(), true) && a.says('Checked: 100 ns'));
await a.shell.getByRole('button', { name: 'Resolve' }).first().click();
await soon('resolving is saved', () => has('status: "resolved"'));
await soon('a resolved comment is no longer marked', async () => (await b.back(), true) && (await a.painted('comment')) === '' && (await b.painted('comment')) === '');
fs.writeFileSync(path.join(dir, files()[0]), texts()[0].replace('status: "resolved"', 'status: "open"'));
await soon('a change made in the file shows on the page', async () => (await b.back(), true) && (await b.painted('comment')).startsWith('Dead time'));

// a comment written while the annotator is not running
await pcs[1].stop();
await b.back();
await soon('the page says that the annotator is not running', async () => (await b.f.textContent('#off')).includes('Start frameshift-annotator'));
await pcs[1].start();
await soon('it works again after a restart', async () => {
  b.f = await pageFrame(b.p);
  await b.back();
  return (await b.painted('comment')).startsWith('Dead time');
});

// a highlight, over two headings
await a.p.keyboard.press('Escape');
await a.drag('Switching losses', 'thermal limits');
await a.press('Highlight');
await soon('a highlight needs no comment', () => files().length === 2);
const split = texts().find((t) => t.includes('Switching losses'));
ok('a highlight over a heading has two passages', (split.match(/"evidence":/g) || []).length === 2, split);
await soon('both parts are marked', async () => /Switching losses.*thermal limits/s.test(await a.painted('highlight')), () => a.painted('highlight'));
await a.clickMark('highlight');
await a.press('Comment');
await a.write('Compare with GaN');
await soon('a highlight can get a comment later', () => files().length === 2 && has('Compare with GaN'));
await soon('it is then marked as a comment', async () => (await a.painted('highlight')) === '' && (await a.painted('comment')).includes('Switching losses'));
await a.p.keyboard.press('Escape');
await a.drag('Buck', 'converter');
await a.press('Highlight');
await soon('another highlight is saved', () => files().length === 3);
await soon('it is marked', async () => (await a.painted('highlight')) === 'Buck converter');
await a.clickMark('highlight');
await a.press('Remove highlight');
await soon('removing it keeps a copy in .trash', () => files().length === 2 && fs.readdirSync(dir + '/.trash').length >= 1);

// a line, its intents and an agent that answers them
const page = 'open-artifacts://artifact/' + pcs[0].url.split('/').pop();
const askOn = async (words, intent) => {
  await a.p.keyboard.press('Escape');
  const box = await a.f.evaluate((words) => {
    const block = [...document.querySelectorAll('#content p, #content h1')].find((e) => e.textContent.includes(words));
    block.scrollIntoView({ block: 'center' });
    const r = block.getBoundingClientRect();
    return [r.left + 20, r.top + 10];
  }, words);
  await a.p.mouse.move(...(await a.at(...box)));
  await a.f.click('#line');
  await a.press(intent);
};
await askOn('Switching losses', 'Go deeper');
await soon('one click marks the whole line and saves the intent', () => has('purpose: "deep_more"') && has('> Switching losses rise with frequency.\n'));
await soon('the page says that no agent waits', async () => (await a.f.textContent('#status')).includes('Claude is not waiting'));
const agent = startAgent(pcs[0]);
await agent.start();
await agent.call('Artifact', { action: 'adopt', url: page });
const waits = agent.call('ArtifactComments', { action: 'wait', timeout_ms: 20000 });
await askOn('Dead time', 'Ask for source');
const request = JSON.stringify(await waits);
ok('a waiting agent gets the highlight', request.includes('Ask for source: what supports this?') && request.includes('raw/Converter.md'), request);
const thread_id = /;thread=(\w+)/.exec(request)?.[1];
await agent.call('ArtifactComments', { action: 'reply', url: page, thread_id, text: '[assumed] No source found yet.' });
await soon('the answer shows under the line', async () => (await a.f.textContent('#content .answers')).includes('No source found yet.'));
await soon('the answer is saved as the agent\'s', () => texts().some((t) => t.includes('No source found yet.') && t.includes('"by": "agent"') && t.includes('purpose: "ask_for_source"')));
await a.p.screenshot({ path: shots + '/answer.png' });

// an answer is a list of points, and each point can be expanded
const answerNext = async (expect, text) => {
  const got = JSON.stringify(await agent.call('ArtifactComments', { action: 'wait', timeout_ms: 20000 }));
  ok('the agent gets: ' + expect, got.includes(expect), got);
  const id = /;thread=(\w+)/.exec(got)?.[1];
  await agent.call('ArtifactComments', { action: 'reply', url: page, thread_id: id, text });
};
const point = (words) => a.f.locator('.answer li, .answer > p').filter({ hasText: words }).last();
const expand = async (words, intent) => {
  await point(words).locator('.point').first().click();
  await a.press(intent);
};
await askOn('The heatsink sets', 'Go deeper');
await answerNext('Go deeper: what does this rest on', '1. [inferred] Heat must **leave** the case.\n2. [assumed] The air is at 40 C.');
await soon('each point of an answer is shown under the line', async () => (await a.f.locator('.answer li').count()) === 2);
await expand('The air is', 'Ask for source');
await expand('Heat must', 'Go deeper');
await soon('both questions wait under their points', async () => (await a.f.locator('li .ask:has-text("Waiting for Claude")').count()) === 2);
const threads = JSON.parse((await agent.call('ArtifactComments', { action: 'read', url: page })).content[0].text).threads;
const heat = threads.find((t) => t.messages.length === 4).id;
const answer = (text) => agent.call('ArtifactComments', { action: 'reply', url: page, thread_id: heat, text });
await answer('> [inferred] Heat must leave the case.\n\n1. [assumed] Conduction comes first.');
await answer('> [assumed] The air is at 40 C.\n\nNo source was found.');
await soon('each answer goes under its own point, in any order', async () =>
  (await a.f.locator('.answer > ol > li:has-text("Heat must") .answer:has-text("Conduction comes first")').count()) === 1 &&
  (await a.f.locator('.answer > ol > li:has-text("The air is") .answer:has-text("No source was found")').count()) === 1);
await expand('Conduction comes first', 'Disagree');
await soon('a disagreement on a deeper point is shown there', async () => (await a.f.locator('li:has-text("Conduction") .ask:has-text("You disagree")').count()) >= 1);
ok('the whole tree is one annotation file', texts().filter((t) => t.includes('Conduction comes first')).length === 1);
await a.p.screenshot({ path: shots + '/tree.png' });
await a.drag('Heat must', 'the case');
ok('text of an answer is not taken for the source', !(await a.f.isVisible('#bubble')));
await a.f.evaluate(() => getSelection().removeAllRanges());
await askOn('The heatsink sets', 'Highlight');
await soon('the line above an answer is still marked exactly', () => texts().some((t) => t.includes('purpose: "highlighting"') && t.includes('> The heatsink sets the thermal limits of the design.\n')));

// going back while a refresh is still reading the file
let release, asked;
const held = new Promise((r) => (release = r)),
  reading = new Promise((r) => (asked = r));
const slow = async (route) => {
  asked();
  await held;
  await route.continue();
};
await a.p.route('**/api/document?*', slow);
await a.back();
await reading;
await a.f.click('#back');
await a.f.waitForSelector('#list:not([hidden])');
const late = a.p.waitForResponse((r) => r.url().includes('/api/document?') && r.request().method() === 'GET');
release();
await (await late).finished();
await a.p.waitForTimeout(300);
ok('a late refresh does not reopen the file', (await a.f.isVisible('#list')) && !(await a.f.isVisible('#reader')));
await a.p.unroute('**/api/document?*', slow);
if (await a.f.isVisible('#list')) await a.f.click('#files button:has-text("Converter")');
await a.f.waitForSelector('#content p:has-text("The heatsink sets")');

// links
await askOn('The heatsink sets', 'Link');
ok('the page asks for the second highlight', (await a.f.textContent('#linking')).includes('The heatsink sets'));
await a.f.click('#back');
await a.f.click('#files button:has-text("Second")');
await a.f.waitForSelector('#content p:has-text("Other text")');
await a.p.keyboard.press('Escape');
await a.drag('Other', 'text');
await a.press('Link here');
await soon('a link is saved as an Obsidian link', () => texts().some((t) => /purpose: "crosslink"[^]*Link: \[\[a-\w+-\w+\|Other text/.test(t)));
const target = /Link: \[\[(a-[\w-]+)/.exec(texts().find((t) => t.includes('"crosslink"')))[1];
ok('the link names the other annotation file', files().includes(target + '.md'));
await soon('the other end shows where the link comes from', async () => (await a.f.textContent('#content')).includes('Linked from The heatsink sets'));
await a.f.click('.joined button');
await soon('a click follows the link', async () => (await a.f.textContent('#title')) === 'Converter notes' && (await a.f.textContent('#content')).includes('Linked to Other text in Second'));
await a.p.screenshot({ path: shots + '/link.png' });

await askOn('Buck converter', 'Disagree');
await soon('a disagreement is saved', () => has('purpose: "disagree"'));
const all = JSON.parse((await agent.call('ArtifactComments', { action: 'read', url: page })).content[0].text).threads;
const objection = all.find((t) => t.messages[0].text === 'I disagree with this.');
ok('a disagreement is not sent', objection && !objection.agent, JSON.stringify(objection));
agent.stop();

// the source changes on disk
fs.writeFileSync(src, String(original).replace('prevents shoot-through', 'avoids shoot-through'));
await a.reload();
await soon('changed text is reported', async () => (await a.f.textContent('#checks')).includes('The marked text was changed'));
await a.p.screenshot({ path: shots + '/changed.png' });
await a.f.click('text=Use the marked place');
await soon('the confirmed place is stored', () => has('> Dead time avoids shoot-through\n'));
fs.renameSync(src, path.join(library, 'raw/Renamed.md'));
await a.f.click('#back');
await soon('a renamed file is reported', async () => (await a.f.textContent('#notices')).includes('A source file with an annotation is gone'));
await a.f.locator('.notice button').first().click();
await soon('the annotation follows the renamed file', async () => has('source: "raw/Renamed.md"') && (await a.painted('comment')) !== '');
fs.writeFileSync(path.join(dir, 'bad.md'), 'not an annotation');
await a.f.click('#back');
await soon('an unreadable file is reported', async () => (await a.f.textContent('#notices')).includes('bad.md'));

const dark = await View.open(pcs[0], { colorScheme: 'dark', viewport: { width: 420, height: 800 } });
ok('a narrow page does not scroll sideways', await dark.f.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
await dark.p.screenshot({ path: shots + '/dark.png' });
ok('nothing is requested from another site', !outside.length, outside);
ok('no page errors', !errors.length, errors);
await browser.close();
await Promise.all(pcs.map((pc) => pc.close()));
fs.rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
console.log(failed ? `${failed} FAILED` : 'all passed');
process.exit(failed ? 1 : 0);
