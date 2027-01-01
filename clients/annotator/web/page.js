// The page inside Open Artifacts. Open Artifacts draws the comments; this draws the sources and the marked text.
import { arrange, flat, sameText } from './answers.js';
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
// Where the person is. It changes when they ask for a place and again when they arrive,
// so a slower refresh, or an older request, never takes them somewhere else.
let visit = 0;
async function go(address) {
  const mine = ++visit;
  const data = await call(address);
  return mine === visit && ++visit ? data : null;
}

async function openList() {
  const next = await go('/api/index');
  if (!next) return;
  index = next;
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
const address = (path) => '/api/document?path=' + encodeURIComponent(path);
async function openDoc(path, id) {
  const next = await go(address(path));
  if (next) await showDoc(next, id);
}

/** Read the open file again, unless the person leaves it meanwhile. */
async function reloadDoc() {
  const now = visit;
  const next = await call(address(doc.path));
  if (now === visit) await showDoc(next);
}

async function showDoc(next, id) {
  const now = visit;
  const same = doc?.path === next.path && doc.hash === next.hash && $('content').childNodes.length;
  doc = next;
  if (!same) {
    assets.forEach(URL.revokeObjectURL);
    assets = [];
    drawn = '';
    await render(doc.text, $('content'));
    if (now !== visit) return;
    drawHead();
  }
  remember(doc.path);
  if ($('reader').hidden) show('reader');
  if (!same && !id) scrollTo(0, 0);
  paint();
  drawChecks();
  await drawAnswers();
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
  const at = range.commonAncestorContainer;
  return $('content').contains(at) && !(at.closest ? at : at.parentElement).closest('.answers') && range.toString().trim() ? range : null;
}

function mark() {
  const range = selected();
  const source = range && toSource(range, $('content'));
  if (range && !source) say('This selection cannot be traced to the source. Start and end it on normal text, not on a footnote number.');
  return source && { source, text: toRanges(...source, $('content')).map(String).join(' ') };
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

const NOT_WAITING = 'Saved. Claude is not waiting for highlights now, and gets this one when it next checks the page.';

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
  if (!asks) anchors.open(threadId, at);
  if (waits) say(NOT_WAITING);
}

// ---- answers under the line
const NAMES = new Map(INTENTS.map(([label, text]) => [text, label]));
const closed = new Set(); // what the person folded away
let drawn = '';

async function drawAnswers() {
  const shown = doc.annotations.filter((a) => a.status !== 'resolved' && ranges.get(a.id)?.length);
  const now = JSON.stringify([doc.path, doc.hash, shown.map((a) => [a.id, a.comment, a.replies, a.links])]);
  if (now === drawn) return;
  drawn = now;
  const blocks = [];
  for (const a of shown) {
    const { asks, loose } = arrange(a);
    const box = make('div', 'answers');
    const left = new Set(asks);
    for (const ask of asks.filter((x) => !x.about)) await drawAsk(a, ask, box, left);
    for (const text of loose) await drawAnswer(a, text, box, left);
    for (const ask of [...left]) await drawAsk(a, ask, box, left); // the point it is about is gone
    for (const link of a.links) box.append(drawLink(link));
    if (box.childNodes.length) blocks.push([a, box]);
  }
  if (now !== drawn) return; // a newer drawing started
  for (const old of document.querySelectorAll('#content .answers')) if (!old.parentElement.closest('.answers')) old.remove();
  const last = new Map();
  for (const [a, box] of blocks) {
    const block = ranges.get(a.id).at(-1).endContainer.parentElement.closest('li, table, pre, p, h1, h2, h3, h4, h5, h6');
    if (!block) continue;
    if (last.has(block)) last.get(block).after(box);
    else if (block.tagName === 'LI') block.append(box);
    else block.after(box);
    last.set(block, box);
  }
  paint();
}

async function drawAsk(a, ask, into, left) {
  if (!left.delete(ask)) return;
  const label = NAMES.get(ask.intent) || ask.intent;
  const fold = make('details', 'ask');
  const key = a.id + ask.key;
  fold.open = !closed.has(key);
  fold.ontoggle = () => (fold.open ? closed.delete(key) : closed.add(key));
  fold.append(make('summary', '', ask.asks ? label : 'You disagree'));
  for (const text of ask.answers) await drawAnswer(a, text, fold, left);
  if (ask.asks && !ask.answers.length) fold.append(make('p', 'quiet', 'Waiting for Claude.'));
  into.append(fold);
}

async function drawAnswer(a, text, into, left) {
  const box = make('div', 'answer');
  await render(text, box);
  into.append(box);
  const points = [...box.querySelectorAll('li, p')].filter((e) => !(e.tagName === 'P' && e.closest('li')));
  for (const point of points) {
    const words = flat([...point.childNodes].filter((n) => !/^(UL|OL)$/.test(n.nodeName)).map((n) => n.textContent).join(''));
    if (!words) continue;
    const add = action('+', () => {
      const ask = ([label, intent, asks]) => action(label, () => askPoint(a, intent, asks, words));
      bubble(add.getBoundingClientRect(), ...INTENTS.map(ask));
    });
    add.className = 'point';
    add.title = 'Expand this point';
    add.setAttribute('aria-label', 'Expand this point');
    const inner = make('div', 'answers');
    for (const ask of [...left]) if (sameText(ask.about, words)) await drawAsk(a, ask, inner, left);
    point.prepend(add);
    if (inner.childNodes.length) point.tagName === 'LI' ? point.append(inner) : point.after(inner);
  }
}

// The point is quoted in the reply, so the file alone says what each answer belongs to.
async function askPoint(a, intent, asks, words) {
  $('bubble').hidden = true;
  const threadId = threadOf(a.id)?.id;
  if (!threadId) return say('This comment is not loaded yet. Try again in a moment.');
  const text = `${intent}\n\n> ${words}`;
  const sent = asks && (await comments.sendToAgent({ threadId, text, operation: crypto.randomUUID() }));
  if (!asks) await comments.reply(threadId, text);
  await refresh();
  if (asks && sent.status !== 'delivered') say(NOT_WAITING);
}

// ---- links between two highlights
let linking = null; // the first highlight, while the person looks for the second

function startLink(from) {
  linking = { ...from, path: doc.path };
  getSelection().removeAllRanges();
  $('bubble').hidden = true;
  $('linking-text').textContent = `Link “${from.label.slice(0, 80)}” to: select a passage or click a highlight, here or in another file.`;
  $('linking').hidden = false;
}
function stopLink() {
  linking = null;
  $('linking').hidden = true;
}

async function linkHere() {
  const m = mark();
  if (!m) return;
  getSelection().removeAllRanges();
  const { id } = await call('/api/create', { path: doc.path, hash: doc.hash, start: m.source[0], end: m.source[1] });
  await linkTo(id, m.text);
}

async function linkTo(id, words) {
  const from = linking;
  $('bubble').hidden = true;
  if (place({ anchor: from.mark }).id === id) return say('This is the highlight that you are linking from. Pick another one.');
  const text = `Link: [[${id}|${flat(words.replace(/[[\]|]/g, ' ')).slice(0, 120)}]]`;
  await comments.create({ anchor: from.mark, label: from.label, text });
  stopLink();
  await refresh();
  say('Linked.');
}

function drawLink(link) {
  const row = make('p', 'joined', link.back ? 'Linked from ' : 'Linked to ');
  if (!link.path) row.append('a highlight that was deleted');
  else {
    row.append(action(flat(link.quote).slice(0, 120), () => openDoc(link.path, link.id)));
    if (link.path !== doc.path) row.append(' in ' + name(link.path));
  }
  return row;
}

function offer() {
  const range = selected();
  if (!range) return;
  if (commenting) return void guard(start)();
  const rects = range.getClientRects();
  if (linking) return bubble(rects[0], action('Link here', linkHere));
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
    action('Link', () => {
      const m = mark();
      if (m) startLink(about(m.source, m.text));
    }),
  );
}

// ---- a whole line with one click
let line = null;
$('content').addEventListener('mousemove', (e) => {
  const block = e.target.closest?.('p, li, h1, h2, h3, h4, h5, h6');
  if (!block || e.target.closest('.answers') || block === line || e.buttons) return;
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
  if (selected() || e.target.closest('.answers')) return;
  for (const [id, list] of ranges) {
    const boxes = list.flatMap((r) => [...r.getClientRects()]);
    if (!boxes.some((b) => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom)) continue;
    const thread = threadOf(id),
      a = doc.annotations.find((x) => x.id === id);
    if (linking && a) return void guard(linkTo)(id, a.places[0].quote);
    if (thread) return void anchors.open(thread.id, pinAt(list));
    if (a)
      return bubble(
        boxes[0],
        action('Comment', () => comment([a.places[0].start, a.places.at(-1).end], a.places[0].quote, a.id)),
        action('Link', () => startLink(about([a.places[0].start, a.places.at(-1).end], a.places[0].quote, a.id))),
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
  if (doc) await reloadDoc();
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
$('linking-stop').onclick = stopLink;
$('back').onclick = guard(openList);
$('retry').onclick = guard(connect);
// pick up a restarted annotator, or files that arrived from another PC
addEventListener('focus', guard(() => ($('off').hidden ? catchUp() : connect())));
new ResizeObserver(paint).observe($('content'));
addEventListener('resize', paint);
await guard(connect)();
window.marked = (id) => (ranges.get(id) || []).map(String).join(''); // for the tests
document.body.dataset.ready = '1';
