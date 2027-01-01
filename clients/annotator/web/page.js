// The page inside Open Artifacts. Open Artifacts draws the comments; this draws the sources and the marked text.
import { render, toRanges, toSource, useAssets } from './render.js';

const $ = (id) => document.getElementById(id);
const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const action = (label, run) => {
  const b = make('button', '', label);
  b.type = 'button';
  b.onclick = guard(run);
  return b;
};
const name = (path) => path.replace(/^raw\//, '').replace(/\.md$/i, '');

let service, // address and token of frameshift-annotator
  anchors, // Open Artifacts' control of the comment pins
  index = { files: [], missing: [], broken: [], problems: [] },
  doc = null,
  threads = [],
  drafts = [],
  commenting = false, // the person turned on Open Artifacts' comment mode
  composing = false, // or a comment did
  ranges = new Map(); // annotation ID -> DOM ranges

// ---- service
async function call(path, body) {
  let response;
  try {
    response = await fetch(service.api + path, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: 'Bearer ' + service.token, ...(body && { 'Content-Type': 'application/json' }) },
      body: body && JSON.stringify(body),
    });
  } catch {
    throw Object.assign(new Error('The annotator is not running.'), { off: true });
  }
  if (response.status === 403) throw Object.assign(new Error('The annotator was started again.'), { off: true });
  if (path.startsWith('/asset') && response.ok) return URL.createObjectURL(await response.blob());
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  return data;
}

let assets = [];
useAssets(async (file) => {
  const address = await call('/asset?name=' + encodeURIComponent(file));
  assets.push(address);
  return address;
});

let timer;
function say(text) {
  $('status').textContent = text;
  $('status').hidden = !text;
  clearTimeout(timer);
  timer = setTimeout(() => ($('status').hidden = true), 7000);
}
const guard =
  (fn) =>
  async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      if (error.off) showOff(error.message);
      else say(error.message);
    }
  };

function show(id) {
  for (const view of ['list', 'reader', 'off']) $(view).hidden = view !== id;
  $('bubble').hidden = $('line').hidden = true;
  line = null;
}
function showOff(title) {
  $('off-title').textContent = title;
  $('off-text').textContent =
    'Start frameshift-annotator on this computer to read your sources. Comments you write before that are saved once it runs.';
  show('off');
  paint();
}

// ---- comments
// A thread's anchor is "<annotation ID>|<source hash>|<start>-<end>|<path>".
function place(pin) {
  const m = /^(a-[^|]+)\|([^|]*)\|(\d+)-(\d+)\|(.*)$/s.exec(typeof pin.anchor === 'string' ? pin.anchor : '');
  return m && { id: m[1], hash: m[2], start: +m[3], end: +m[4], path: m[5] };
}
const threadOf = (id) => threads.find((t) => place(t)?.id === id);

function newId() {
  const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, '');
  const random = [...crypto.getRandomValues(new Uint8Array(3))].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `a-${stamp}-${random}`;
}

const about = (source, text, id = newId()) => ({
  mark: `${id}|${doc.hash.slice(7, 19)}|${source[0]}-${source[1]}|${doc.path}`,
  label: text.replace(/\s+/g, ' ').trim().slice(0, 200),
  detail: doc.path,
});

async function comment(source, text, id) {
  const { mark, ...words } = about(source, text, id);
  $('bubble').hidden = true;
  const at = pinAt(toRanges(...source, $('content')));
  composing = !commenting;
  // The first call only closes a card that is still open.
  const { opened } = await anchors.compose(mark, at, words);
  if (!opened && !(await anchors.compose(mark, at, words)).opened) say('Post or discard the comment you are writing first.');
}

// ---- library
async function openList() {
  index = await call('/api/index');
  remember(null);
  doc = null;
  show('list');
  drawList();
  paint();
}

function drawList() {
  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = index.files.filter(
    (f) => words.every((w) => f.path.toLowerCase().includes(w)) && (!$('only').checked || f.annotations),
  );
  $('files').replaceChildren(
    ...shown.map((f) => {
      const row = make('li'),
        b = action('', () => openDoc(f.path));
      const date = new Date(f.changed * 1000);
      b.append(
        make('span', 'name', name(f.path)),
        ...(f.annotations ? [make('span', 'quiet', f.annotations === 1 ? '1 annotation' : f.annotations + ' annotations')] : []),
        make('span', 'quiet', date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })),
      );
      row.append(b);
      return row;
    }),
  );
  $('none').hidden = shown.length > 0;
  $('none').textContent = index.files.length ? 'No file matches.' : 'The raw folder has no Markdown files yet.';
  $('notices').replaceChildren(...problems(index), ...index.missing.map(missing), ...index.broken.map(broken));
}

function notice(title, ...rest) {
  const box = make('div', 'notice');
  box.append(make('strong', '', title), ...rest);
  return box;
}
const problems = (from) => from.problems.map((text) => notice('A comment is not saved to your library yet', make('p', '', text)));
const broken = (b) => notice('An annotation file cannot be read', make('p', '', `${b.file}: ${b.reason}`));
function missing(m) {
  const one = m.candidates.length === 1 && m.candidates[0];
  return notice(
    'A source file with an annotation is gone',
    make('p', '', m.source),
    make('p', 'quote', m.quote.slice(0, 160)),
    one
      ? action('Use ' + name(one), async () => {
          const d = await call('/api/document?path=' + encodeURIComponent(one));
          await call('/api/confirm', { id: m.id, rev: m.rev, path: d.path, hash: d.hash });
          await openDoc(one);
        })
      : make('p', '', m.candidates.length ? 'Several files have the same content, so none is suggested.' : 'No other file has the same content.'),
  );
}

// ---- document
async function openDoc(path, id) {
  const next = await call('/api/document?path=' + encodeURIComponent(path));
  const same = doc?.path === next.path && doc.hash === next.hash && $('content').childNodes.length;
  doc = next;
  if (!same) {
    assets.forEach(URL.revokeObjectURL);
    assets = [];
    await render(doc.text, $('content'));
    drawHead();
  }
  remember(path);
  if ($('reader').hidden) show('reader');
  if (!same && !id) scrollTo(0, 0);
  paint();
  drawChecks();
  if (id) reveal(id);
}

function drawHead() {
  const front = /^\ufeff?---\r?\n([\s\S]*?)\r?\n---/.exec(doc.text)?.[1] || '';
  const field = (key) => new RegExp(`^${key}:[ \\t]*["']?(.*?)["']?[ \\t]*$`, 'm').exec(front)?.[1] || '';
  $('title').textContent = field('title') || name(doc.path);
  const about = $('about');
  about.replaceChildren();
  let site = null;
  try {
    site = new URL(field('source') || field('url'));
  } catch {
    // the file names no address
  }
  if (field('published')) about.append(field('published'));
  if (site && /^https?:$/.test(site.protocol)) {
    const link = make('a', 'link', site.hostname.replace(/^www\./, ''));
    link.href = site.href;
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    if (about.childNodes.length) about.append(' · ');
    about.append(link);
  }
  // the title is shown above, so a first heading that repeats it is hidden, not removed: its positions stay valid
  const first = $('content').querySelector('h1');
  if (first && first === $('content').firstElementChild && first.textContent.trim() === $('title').textContent) first.hidden = true;
}

const unsure = (a) => a.places.filter((p) => p.state !== 'attached');

function drawChecks() {
  $('checks').replaceChildren(
    ...problems(doc),
    ...doc.annotations.filter((a) => unsure(a).length).map((a) => {
      const lost = unsure(a).some((p) => p.state === 'lost');
      const changed = unsure(a).filter((p) => p.state === 'changed');
      const remove = () => removeMark(a);
      if (lost)
        return notice(
          'A marked passage is no longer in this file',
          make('p', 'quote', a.places[0].quote.slice(0, 300)),
          action('Delete annotation', remove),
        );
      return notice(
        changed.length ? 'The marked text was changed' : 'A marked passage may have moved',
        make('p', 'quote', a.places[0].quote.slice(0, 300)),
        ...changed.map((p) => make('p', '', 'Now: ' + p.text.slice(0, 300))),
        action('Use the marked place', async () => {
          await call('/api/confirm', { id: a.id, rev: a.rev, path: doc.path, hash: doc.hash });
          await openDoc(doc.path);
        }),
        action('Show it', () => reveal(a.id)),
      );
    }),
  );
}

// ---- marks and pins
function pinAt(list) {
  const box = list[0]?.getBoundingClientRect();
  if (!box) return null;
  const right = $('content').getBoundingClientRect().right;
  return { x: Math.min(right + 16, innerWidth - 36) + scrollX, y: box.top + scrollY + 10 };
}

function paint() {
  const sets = { highlight: [], comment: [], check: [] },
    pins = {};
  ranges = new Map();
  if (doc && !$('reader').hidden) {
    const root = $('content');
    for (const a of doc.annotations) {
      const list = a.places.flatMap((p) => ('start' in p ? toRanges(p.start, p.end, root) : []));
      const thread = threadOf(a.id);
      ranges.set(a.id, list);
      if (a.status === 'resolved' || thread?.resolved) continue;
      sets[unsure(a).length ? 'check' : a.comment || thread ? 'comment' : 'highlight'].push(...list);
    }
    for (const pin of [...threads, ...drafts]) {
      const p = place(pin);
      if (p?.path !== doc.path || ranges.has(p.id) || !p.hash || !doc.hash.startsWith('sha256:' + p.hash)) continue;
      const list = toRanges(p.start, p.end, root); // written a moment ago, not in a file yet
      ranges.set(p.id, list);
      if (!pin.resolved) sets.comment.push(...list);
    }
  }
  for (const pin of [...threads, ...drafts]) {
    const p = place(pin);
    pins[pin.id] = (p && p.path === doc?.path && pinAt(ranges.get(p.id) || [])) || null;
  }
  for (const [key, list] of Object.entries(sets)) CSS.highlights.set(key, new Highlight(...list));
  anchors?.placed(pins);
}

function reveal(id) {
  const range = ranges.get(id)?.[0];
  if (range) scrollTo({ top: range.getBoundingClientRect().top + scrollY - innerHeight / 3 });
}

async function removeMark(a) {
  const thread = threadOf(a.id);
  if (thread) await comments.delete(thread.id);
  else await call('/api/delete', { id: a.id, rev: a.rev });
  await refresh();
  say('Deleted. A copy is in annotations/.trash.');
}

// ---- selecting text
function selected() {
  const s = getSelection();
  if (!doc || $('reader').hidden || !s.rangeCount || s.isCollapsed) return null;
  const range = s.getRangeAt(0);
  return $('content').contains(range.commonAncestorContainer) && range.toString().trim() ? range : null;
}

function mark() {
  const range = selected();
  const source = range && toSource(range, $('content'));
  if (range && !source) say('This selection cannot be traced to the source. Start and end it on normal text, not on a footnote number.');
  return source && { source, text: range.toString() };
}

function bubble(rect, ...buttons) {
  const b = $('bubble');
  b.replaceChildren(...buttons);
  b.hidden = false;
  const above = rect.top - b.offsetHeight - 8;
  b.style.left = Math.max(8, Math.min(rect.left, innerWidth - b.offsetWidth - 8)) + scrollX + 'px';
  b.style.top = (above > 8 ? above : rect.bottom + 8) + scrollY + 'px';
}

const start = async () => {
  const m = mark();
  if (!m) return;
  getSelection().removeAllRanges();
  await comment(m.source, m.text);
};

// The intents of ADR-0037, except crosslink. The comment is the request, so the annotation file shows what was asked.
// The first three ask an agent; the last one is the person's own act and asks nothing.
const INTENTS = [
  ['Go deeper', 'Go deeper: what does this rest on, one level down?', true],
  ['Ask for source', 'Ask for source: what supports this?', true],
  ['Explain term', 'Explain term: what does this mean here?', true],
  ['Disagree', 'I disagree with this.', false],
];

async function intend(text, asks) {
  const m = mark();
  if (!m) return;
  getSelection().removeAllRanges();
  $('bubble').hidden = true;
  const { mark: anchor, label, detail } = about(m.source, m.text);
  const at = pinAt(toRanges(...m.source, $('content')));
  const sent = asks && (await comments.sendToAgent({ anchor, label, detail, text }));
  const { threadId } = sent || (await comments.create({ anchor, label, text }));
  const waits = asks && sent.status !== 'delivered';
  await refresh();
  anchors.open(threadId, at);
  if (waits) say('Saved. Claude is not waiting for highlights now, and gets this one when it next checks the page.');
}

function offer() {
  const range = selected();
  if (!range) return;
  if (commenting) return void guard(start)();
  const rects = range.getClientRects();
  bubble(
    rects[0],
    action('Comment', start),
    action('Highlight', async () => {
      const m = mark();
      if (!m) return;
      getSelection().removeAllRanges();
      $('bubble').hidden = true;
      await call('/api/create', { path: doc.path, hash: doc.hash, start: m.source[0], end: m.source[1] });
      await openDoc(doc.path);
    }),
    ...INTENTS.map(([label, text, asks]) => action(label, () => intend(text, asks))),
  );
}

// ---- a whole line with one click
let line = null;
$('content').addEventListener('mousemove', (e) => {
  const block = e.target.closest?.('p, li, h1, h2, h3, h4, h5, h6');
  if (!block || block === line || e.buttons) return;
  line = block;
  const box = $('line').style;
  box.left = Math.max(0, $('content').getBoundingClientRect().left - 32) + scrollX + 'px';
  box.top = block.getBoundingClientRect().top + scrollY + 2 + 'px';
  $('line').hidden = false;
});
$('line').onmousedown = (e) => e.preventDefault();
$('line').onclick = () => {
  if (line?.isConnected) getSelection().selectAllChildren(line);
  offer();
};

document.addEventListener('mouseup', (e) => {
  if (!e.target.closest?.('#bubble, #line')) setTimeout(offer);
});
document.addEventListener('keyup', (e) => {
  if (e.shiftKey || e.key === 'Shift') offer();
});
document.addEventListener('mousedown', (e) => {
  if (!e.target.closest?.('#bubble')) $('bubble').hidden = true;
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') $('bubble').hidden = true;
});
$('bubble').onmousedown = (e) => e.preventDefault(); // keep the selection

$('content').addEventListener('click', (e) => {
  const href = e.target.closest('[data-href]')?.dataset.href;
  if (href && (e.ctrlKey || e.metaKey)) return void open(href, '_blank', 'noopener,noreferrer');
  if (selected()) return;
  for (const [id, list] of ranges) {
    const boxes = list.flatMap((r) => [...r.getClientRects()]);
    if (!boxes.some((b) => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom)) continue;
    const thread = threadOf(id),
      a = doc.annotations.find((x) => x.id === id);
    if (thread) return void anchors.open(thread.id, pinAt(list));
    if (a)
      return bubble(
        boxes[0],
        action('Comment', () => comment([a.places[0].start, a.places.at(-1).end], a.places[0].quote, a.id)),
        action('Remove highlight', () => removeMark(a)),
      );
  }
});

// ---- start
const remember = (path) => {
  try {
    if (path) localStorage.setItem('open', path);
    else localStorage.removeItem('open');
  } catch {
    // the page then starts at the list
  }
};
const remembered = () => {
  try {
    return localStorage.getItem('open');
  } catch {
    return null;
  }
};

const refresh = async () => {
  if (!service) return;
  await call('/api/sync', {}); // so that the files already hold what the comments say
  if (doc) await openDoc(doc.path);
  else if (!$('list').hidden) {
    index = await call('/api/index');
    drawList();
  }
};
// Node.js on Linux does not always see that a file was replaced, and then the comment cards would be old.
// Asking to delete a message that does not exist changes nothing and makes Open Artifacts read the file again.
let listed = '';
const snapshot = async () => JSON.stringify((await comments.list()).map((t) => [t.id, t.resolved, t.messages.map((m) => m.text)]));
async function catchUp() {
  if (service) await call('/api/sync', {});
  const now = await snapshot();
  const [first] = JSON.parse(now);
  if (now !== listed && first) await comments.delete(first[0], 'no-such-message');
  else await refresh();
}

let queued;
const refreshSoon = () => {
  clearTimeout(queued);
  queued = setTimeout(guard(refresh), 300);
};

const connect = async () => {
  const response = await fetch('connection.json', { cache: 'no-store' });
  if (!response.ok) throw Object.assign(new Error('This page is not connected yet.'), { off: true });
  service = await response.json();
  const path = doc?.path || remembered();
  if (path) {
    try {
      return await openDoc(path);
    } catch (error) {
      if (error.off) throw error; // else the file is gone: show the list
    }
  }
  await openList();
};

const comments = await window.openArtifacts.use('comments');
anchors = await comments.customAnchors({
  pinsOutsideMode: true,
  mode: (on) => {
    commenting = on && !composing;
    composing = false;
    if (!commenting) return;
    if (selected()) guard(start)();
    else if (doc) say('Select text to comment on it.');
  },
  threads: (pins) => {
    threads = pins;
    paint();
    guard(async () => (listed = await snapshot()))();
    refreshSoon();
  },
  drafts: (pins) => {
    drafts = pins;
    paint();
  },
  posted: guard(refresh),
  reveal: guard(async (id) => {
    const p = place([...threads, ...drafts].find((x) => x.id === id) || {});
    if (!p) return;
    if (p.path !== doc?.path) await openDoc(p.path, p.id);
    else reveal(p.id);
  }),
});
$('search').oninput = $('only').onchange = drawList;
$('back').onclick = guard(openList);
$('retry').onclick = guard(connect);
// pick up a restarted annotator, or files that arrived from another PC
addEventListener('focus', guard(() => ($('off').hidden ? catchUp() : connect())));
new ResizeObserver(paint).observe($('content'));
addEventListener('resize', paint);
await guard(connect)();
window.marked = (id) => (ranges.get(id) || []).map(String).join(''); // for the tests
document.body.dataset.ready = '1';
