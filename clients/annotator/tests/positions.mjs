// Drag real selections over your own files and check each one with a second Markdown parser.
// It creates annotations, so start the app on a COPY of a library.
// Usage: node tests/positions.mjs URL SEED SHARD SHARDS
import MarkdownIt from 'markdown-it';
import { chromium } from 'playwright';

const [url, base, shard, shards] = [process.argv[2], ...process.argv.slice(3).map(Number)];
const md = MarkdownIt({ html: false });
let seed;
const rnd = () => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
const N = (x) =>
  x
    .replace(/<\/?[a-z][^>\n]*>/gi, '')
    .replace(/!\[\[[^\]\n]+\]\]/g, '')
    .replace(/\[\[(?:[^\]|\n]*\|)?|\]\]/g, '')
    .replace(/&amp;/g, '&')
    .replace(/\[\^\d+\]:/g, '')
    .replace(/\[\^(\d+)\]/g, '$1')
    .replace(/Footnotes|↩/g, '')
    .replace(/\s/g, '');
const browser = await chromium.launch();
const p = await browser.newPage({ viewport: { width: 1400, height: 900 } });
const rows = [];
p.on('pageerror', (e) => {
  console.log('PAGEERROR', e.message);
});
p.on('dialog', (d) => d.accept());
await p.goto(url);
await p.waitForFunction(() => window.ready, null, { polling: 50 });
const files = (await p.evaluate(() => fetch('/api/index').then((r) => r.json()))).files;
for (const [fi, f] of files.entries()) {
  if (fi % shards !== shard) continue;
  seed = base * 1000 + fi * 7919;
  for (let q = 0; q < 5; q++) rnd();
  await p.evaluate((f) => {
    location.hash = '#' + encodeURIComponent(f);
  }, f);
  await p.waitForFunction((t) => document.title === t, f.slice(4, -3));
  await p.waitForTimeout(150);
  // Let every image load or fail first, because text that moves under the mouse is not what this test measures.
  await p.evaluate(() =>
    document.querySelectorAll('#content img').forEach((i) => {
      i.loading = 'eager';
    }),
  );
  await p.waitForFunction(
    () => [...document.querySelectorAll('#content img')].every((i) => i.complete && i.naturalWidth),
    null,
    { polling: 50 },
  );
  for (const want of ['table', 'link', 'repeat', 'cross', 'random']) {
    let t = null,
      kind = want;
    for (let tries = 0; tries < 30 && !t; tries++) {
      if (tries > 14) kind = 'random';
      t = await p.evaluate(
        ({ kind, r1, r2, r3 }) => {
          const c = document.getElementById('content'),
            box = document.getElementById('reader'),
            w = document.createTreeWalker(c, NodeFilter.SHOW_TEXT),
            T = [];
          for (let n = w.nextNode(); n; n = w.nextNode()) if (n.data.trim().length > 1) T.push(n);
          const cnt = {};
          T.forEach((n) => (cnt[n.data.trim()] = (cnt[n.data.trim()] || 0) + 1));
          const H = 'h1,h2,h3,h4,h5,h6';
          const P = {
            table: () => T.filter((n) => n.parentElement.closest('td,th')),
            link: () => T.filter((n) => n.parentElement.closest('.link,.wikilink')),
            repeat: () => T.filter((n) => cnt[n.data.trim()] > 1 && n.data.trim().length > 3),
            cross: () =>
              T.filter((n, i) => T[i + 1]?.parentElement.closest(H) && !n.parentElement.closest(H)),
            random: () => T,
          }[kind]();
          if (!P.length) return null;
          const n = P[Math.floor(r1 * P.length)];
          let s = Math.floor(r2 * Math.max(1, n.length - 2)),
            e,
            m = n;
          if (kind === 'repeat') {
            s = 0;
            e = n.length;
          } else if (kind === 'cross') {
            m = T[T.indexOf(n) + 1];
            e = m.length;
          } else {
            e = s + 8 + Math.floor(r3 * 200);
            while (e > m.length) {
              const x = T[T.indexOf(m) + 1];
              if (!x) {
                e = m.length;
                break;
              }
              e -= m.length;
              m = x;
            }
          }
          while (s < n.length && /\s/.test(n.data[s])) s++;
          while (e > 1 && /\s/.test(m.data[e - 1])) e--;
          if (m === n && e <= s) return null;
          const R = (n, a) => {
            const r = document.createRange();
            r.setStart(n, a);
            r.setEnd(n, a + 1);
            const q = r.getClientRects();
            return q[q.length - 1];
          };
          box.scrollTop = 0;
          let a = R(n, s);
          if (!a) return null;
          box.scrollTop = a.top - 150;
          a = R(n, s);
          const z = R(m, e - 1);
          if (!z || z.bottom > 880 || z.top < 5 || a.top < 5 || a.left < 280 || z.right > 1050) return null;
          const r = document.createRange();
          r.setStart(n, s);
          r.setEnd(m, e);
          const pre = document.createRange();
          pre.setStart(c, 0);
          pre.setEnd(n, s);
          return {
            x1: a.left + 0.5,
            y1: (a.top + a.bottom) / 2,
            x2: z.right - 0.5,
            y2: (z.top + z.bottom) / 2,
            plan: r.toString(),
            before: pre.toString(),
          };
        },
        { kind, r1: rnd(), r2: rnd(), r3: rnd() },
      );
    }
    const row = { f, kind };
    rows.push(row);
    if (!t) {
      row.verdict = 'no-target';
      continue;
    }
    await p.evaluate(() => {
      window.lastSelection = null;
      getSelection().removeAllRanges();
    });
    await p.mouse.move(t.x1, t.y1);
    await p.mouse.down();
    await p.mouse.move((t.x1 + t.x2) / 2, (t.y1 + t.y2) / 2, { steps: 3 });
    await p.mouse.move(t.x2, t.y2, { steps: 3 });
    const sel = await p.evaluate(() => getSelection().toString());
    await p.mouse.up();
    row.sel = sel;
    try {
      await p.waitForSelector('#add:not([hidden])', { timeout: 3000 });
    } catch {
      row.verdict = 'NO BUTTON';
      row.t = t;
      row.now = await p.evaluate(() => {
        const g = getSelection(),
          r = g.rangeCount && g.getRangeAt(0);
        return {
          s: String(g),
          add: document.getElementById('add').outerHTML,
          in: r && document.getElementById('content').contains(r.commonAncestorContainer),
          c: r && r.commonAncestorContainer.nodeName,
          end: r && r.endContainer.nodeName,
          rects: r && [...r.getClientRects()].slice(-2),
        };
      });
      continue;
    }
    await p.click('#add');
    const got = await p.evaluate(() => window.lastSelection?.source);
    if (!got) {
      row.verdict = 'refused';
      row.reason = await p.textContent('#status');
      continue;
    }
    await p.click('.card.new .main');
    await p.waitForFunction(
      () =>
        /Saved|bad/.test(
          document.getElementById('status').textContent + document.getElementById('status').className,
        ),
      null,
      { timeout: 5000 },
    );
    row.status = await p.textContent('#status');
    if (row.status !== 'Saved.') {
      row.verdict = 'refused';
      row.reason = row.status;
      await p.click('.card.new button:not(.main)');
      continue;
    }
    const id = decodeURIComponent((await p.evaluate(() => location.hash)).split('/').pop());
    const o = await p.evaluate(
      async ({ f, id }) => {
        const d = await (await fetch('/api/document?path=' + encodeURIComponent(f))).json();
        return {
          text: d.text,
          places: d.annotations.find((a) => a.id === id).places,
          painted: [...CSS.highlights.get('active')].map((r) => r.toString()).join(''),
        };
      },
      { f, id },
    );
    const src = o.text,
      [s, e] = got,
      marked = src.slice(0, s) + '\ue000' + src.slice(s, e) + '\ue001' + src.slice(e),
      fm = /^\ufeff?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(src);
    const v = await p.evaluate(
        (h) => new DOMParser().parseFromString(h, 'text/html').body.textContent,
        md.render(marked.slice(fm ? fm[0].length : 0)),
      ),
      i = v.indexOf('\ue000'),
      j = v.indexOf('\ue001');
    let at = s,
      whole = true;
    for (const q of o.places) {
      whole &&=
        q.state === 'attached' &&
        !src.slice(at, q.start).trim() &&
        q.text === src.slice(q.start, q.end).replace(/\r\n/g, '\n').normalize('NFC');
      at = q.end;
    }
    whole &&= !src.slice(at, e).trim();
    Object.assign(row, {
      passages: o.places.length,
      startOk: N(v.slice(0, i)) === N(t.before),
      textOk: N(v.slice(i + 1, j)) === N(sel),
      whole,
      paintOk: N(o.painted) === N(sel),
      unique: src.split(src.slice(s, e)).length === 2,
    });
    row.verdict = (row.startOk || row.unique) && row.textOk && whole && row.paintOk ? 'correct' : 'CHECK';
    if (row.verdict === 'CHECK') Object.assign(row, { v: v.slice(i, j + 1), painted: o.painted });
  }
}
const count = (verdict) => rows.filter((row) => row.verdict === verdict).length;
const wrong = rows.filter((row) => !['correct', 'refused', 'no-target'].includes(row.verdict));
wrong.forEach((row) => console.log(JSON.stringify(row)));
console.log(
  JSON.stringify({
    correct: count('correct'),
    split: rows.filter((row) => row.passages > 1).length,
    refused: count('refused'),
    noTarget: count('no-target'),
    wrong: wrong.length,
  }),
);
await browser.close();
process.exit(wrong.length ? 1 : 0);
