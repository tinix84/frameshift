import { render, toRanges, toSource } from './render.js';

const $ = (id) => document.getElementById(id);
const make = (tag, cls, text) => {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
};
const PURPOSE = { highlighting: 'Highlight', commenting: 'Comment', questioning: 'Question' };
let index = { files: [], counts: {}, missing: [], broken: [] },
  doc = null,
  active = null,
  pending = null;
let places = new Map(); // annotation ID -> DOM ranges
const drafts = new Map(); // annotation ID -> unsaved { comment, purpose }

async function api(path, body) {
  let response;
  try {
    response = await fetch(
      path,
      body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) },
    );
  } catch {
    throw Object.assign(
      new Error('The app is not running. Start frameshift-annotator again and open its new address.'),
      { status: 0 },
    );
  }
  if (response.status === 403)
    throw Object.assign(
      new Error(
        'This page is out of date. Open the address frameshift-annotator printed when it last started.',
      ),
      { status: 403 },
    );
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  return data;
}

let timer;
function say(text, bad) {
  const s = $('status');
  s.textContent = text;
  s.className = bad ? 'bad' : '';
  clearTimeout(timer);
  if (!bad)
    timer = setTimeout(() => {
      s.textContent = '';
    }, 6000);
}
const guard =
  (fn) =>
  async (...args) => {
    try {
      return await fn(...args);
    } catch (error) {
      say(error.message, true);
    }
  };

// ---- files
async function loadIndex() {
  index = await api('/api/index');
  drawFiles();
  drawMissing();
}

function drawFiles() {
  const words = $('search').value.toLowerCase().split(/\s+/).filter(Boolean),
    list = $('files');
  const only = $('only').checked;
  const shown = index.files.filter(
    (f) => words.every((w) => f.toLowerCase().includes(w)) && (!only || index.counts[f]),
  );
  list.replaceChildren(
    ...shown.map((f) => {
      const b = make('button', f === doc?.path ? 'file on' : 'file');
      b.append(make('span', '', f.replace(/^raw\//, '').replace(/\.md$/i, '')));
      if (index.counts[f]) b.append(make('b', '', index.counts[f]));
      b.title = f;
      b.onclick = guard(() => open(f));
      return b;
    }),
  );
  $('count').textContent =
    shown.length === index.files.length
      ? `${shown.length} files`
      : `${shown.length} of ${index.files.length} files`;
}

function drawMissing() {
  const box = $('missing');
  box.replaceChildren();
  box.hidden = !index.missing.length && !index.broken.length;
  for (const m of index.missing) {
    const card = make('div', 'warn');
    card.append(
      make('strong', '', 'Source file not found'),
      make('p', '', m.source),
      make('p', 'quote', m.quote.slice(0, 160)),
    );
    if (m.candidates.length !== 1)
      card.append(
        make(
          'p',
          '',
          m.candidates.length
            ? 'Several files have the same content, so no match is suggested.'
            : 'No file in raw/ has the same content.',
        ),
      );
    else {
      const b = make('button', '', 'Use ' + m.candidates[0].replace(/^raw\//, ''));
      b.onclick = guard(async () => {
        const d = await api('/api/document?path=' + encodeURIComponent(m.candidates[0]));
        await api('/api/confirm', { id: m.id, rev: m.rev, path: d.path, hash: d.hash });
        await loadIndex();
        await open(d.path, m.id);
        say('Annotation moved to the renamed file.');
      });
      card.append(b);
    }
    box.append(card);
  }
  for (const b of index.broken) {
    const card = make('div', 'warn');
    card.append(
      make('strong', '', 'Annotation file could not be read'),
      make('p', '', `${b.file}: ${b.reason}`),
    );
    box.append(card);
  }
}

// ---- document
const dirty = () => drafts.size > 0 || (pending && $('new-comment')?.value.trim());

async function open(path, id) {
  if (path !== doc?.path && dirty() && !confirm('Discard the comment you have not saved?')) return;
  if (path !== doc?.path) {
    drafts.clear();
    pending = null;
  }
  const next = await api('/api/document?path=' + encodeURIComponent(path));
  const same = doc && next.path === doc.path && next.hash === doc.hash;
  doc = next;
  if (!same) {
    await render(doc.text, $('content'));
    $('reader').scrollTop = 0;
    pending = null;
  }
  $('title').textContent = path.replace(/^raw\//, '').replace(/\.md$/i, '');
  document.title = $('title').textContent;
  active = id || (same ? active : null);
  history.replaceState(null, '', link(path, active));
  place();
  drawFiles();
  drawPanel();
  if (id) focus(id, true);
}

const link = (path, id) => '#' + encodeURIComponent(path) + (id ? '/' + id : '');
const refresh = async (id) => {
  await loadIndex();
  if (doc) await open(doc.path, id);
};

function place() {
  places = new Map();
  for (const a of doc.annotations)
    places.set(
      a.id,
      a.places.flatMap((p) =>
        'start' in p && p.state !== 'lost' ? toRanges(p.start, p.end, $('content')) : [],
      ),
    );
  paint();
}

function paint() {
  if (!window.Highlight)
    return say(
      'This browser cannot show highlights. Use a current version of Edge, Chrome, Firefox or Safari.',
      true,
    );
  const sets = { saved: [], question: [], unsure: [], active: [], pending: pending?.ranges || [] };
  for (const a of doc?.annotations || []) {
    const kind = a.places.some((p) => p.state !== 'attached')
      ? 'unsure'
      : a.purpose === 'questioning'
        ? 'question'
        : 'saved';
    sets[kind].push(...places.get(a.id));
    if (a.id === active) sets.active.push(...places.get(a.id));
  }
  Object.entries(sets).forEach(([name, ranges], i) => {
    const h = new Highlight(...ranges);
    h.priority = i;
    CSS.highlights.set(name, h);
  });
}

function focus(id, scroll) {
  active = id;
  paint();
  history.replaceState(null, '', link(doc.path, id));
  document.querySelectorAll('.card').forEach((c) => c.classList.toggle('on', c.dataset.id === id));
  document.querySelector(`.card[data-id="${id}"]`)?.scrollIntoView({ block: 'nearest' });
  const range = places.get(id)?.[0];
  if (scroll && range) {
    const r = $('reader');
    r.scrollTop += range.getBoundingClientRect().top - r.getBoundingClientRect().top - r.clientHeight / 3;
  }
}

// ---- panel
function editor(values, onSave, onCancel, areaId) {
  const form = make('div', 'editor'),
    area = make('textarea'),
    row = make('div', 'row'),
    select = make('select');
  area.value = values.comment;
  area.placeholder = 'Comment (optional)';
  area.rows = 4;
  area.setAttribute('aria-label', 'Comment');
  if (areaId) area.id = areaId;
  for (const [k, v] of Object.entries(PURPOSE)) select.append(new Option(v, k));
  select.value = values.purpose;
  select.setAttribute('aria-label', 'Type');
  const save = make('button', 'main', 'Save'),
    cancel = make('button', '', 'Cancel');
  const run = async () => {
    save.disabled = true;
    await guard(() => onSave({ comment: area.value, purpose: select.value }))();
    save.disabled = false;
  };
  save.onclick = run;
  cancel.onclick = onCancel;
  area.onkeydown = (e) => {
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) run();
  };
  area.oninput = select.onchange = () => {
    values.comment = area.value;
    values.purpose = select.value;
  };
  row.append(select, save, cancel);
  form.append(area, row);
  return form;
}

function drawPanel() {
  const panel = $('cards');
  panel.replaceChildren();
  if (!doc) return;
  if (pending) {
    const card = make('div', 'card new');
    card.append(make('p', 'quote', pending.text));
    card.append(
      editor(
        pending.values,
        async (v) => {
          try {
            const purpose = v.purpose === 'highlighting' && v.comment.trim() ? 'commenting' : v.purpose;
            const { id } = await api('/api/create', {
              path: doc.path,
              hash: doc.hash,
              start: pending.source[0],
              end: pending.source[1],
              comment: v.comment,
              purpose,
            });
            pending = null;
            await refresh(id);
            say('Saved.');
          } catch (e) {
            if (e.status === 409) {
              const text = v.comment;
              await refresh();
              if (text) navigator.clipboard?.writeText(text).catch(() => {});
            }
            throw e;
          }
        },
        () => {
          pending = null;
          paint();
          drawPanel();
        },
        'new-comment',
      ),
    );
    panel.append(card);
  }
  const sorted = [...doc.annotations].sort((a, b) => (a.places[0].start ?? 1e9) - (b.places[0].start ?? 1e9));
  if (!sorted.length && !pending)
    panel.append(make('p', 'empty', 'Select text in the document to highlight it.'));
  for (const a of sorted) panel.append(cardFor(a));
}

function cardFor(a) {
  const card = make('div', a.id === active ? 'card on' : 'card');
  card.dataset.id = a.id;
  card.onclick = (e) => {
    if (!e.target.closest('button,textarea,select')) focus(a.id, true);
  };
  if (a.versions.length) {
    card.append(
      make('strong', '', 'Two versions of this annotation'),
      make(
        'p',
        'hint',
        'It was probably edited on two PCs before they synced. Choose which one to keep. The other goes to annotations/.trash.',
      ),
    );
    for (const v of a.versions) {
      const box = make('div', 'version');
      box.append(
        make('p', 'hint', new Date(v.modified).toLocaleString()),
        make('p', 'comment', v.comment || 'No comment'),
      );
      const keep = make('button', '', 'Keep this version');
      keep.onclick = guard(async () => {
        await api('/api/keep', { id: a.id, rev: v.rev });
        await refresh(a.id);
        say('Kept one version.');
      });
      box.append(keep);
      card.append(box);
    }
    return card;
  }
  for (const p of a.places) card.append(make('p', 'quote', p.quote));
  const unsure = a.places.filter((p) => p.state !== 'attached');
  if (unsure.length) {
    const warn = make('div', 'warn'),
      lost = unsure.some((p) => p.state === 'lost');
    warn.append(
      make(
        'strong',
        '',
        lost
          ? 'Passage not found'
          : unsure.some((p) => p.state === 'changed')
            ? 'The source text changed'
            : 'The passage may have moved',
      ),
    );
    if (!lost) {
      for (const p of unsure) if (p.state === 'changed') warn.append(make('p', '', 'Now: ' + p.text));
      const yes = make('button', '', 'Use the marked place');
      yes.onclick = guard(async () => {
        await api('/api/confirm', { id: a.id, rev: a.rev, path: doc.path, hash: doc.hash });
        await refresh(a.id);
        say('Place confirmed.');
      });
      warn.append(yes);
    } else
      warn.append(make('p', '', 'The quote above is kept. Highlight the text again if it still exists.'));
    card.append(warn);
  }
  const draft = drafts.get(a.id);
  if (draft) {
    card.append(
      editor(
        draft,
        async (v) => {
          try {
            await api('/api/update', { id: a.id, rev: a.rev, ...v });
          } catch (e) {
            if (e.status === 409) await refresh(a.id);
            throw e;
          } // the draft stays open
          drafts.delete(a.id);
          await refresh(a.id);
          say('Saved.');
        },
        () => {
          drafts.delete(a.id);
          drawPanel();
        },
      ),
    );
    if (draft.base !== a.comment)
      card.append(make('p', 'hint', 'Saved version: ' + (a.comment || 'no comment')));
    return card;
  }
  if (a.comment) card.append(make('p', 'comment', a.comment));
  const row = make('div', 'row');
  row.append(make('span', 'hint', PURPOSE[a.purpose] + ' · ' + a.created.slice(0, 10)));
  const edit = make('button', '', 'Edit'),
    copy = make('button', '', 'Copy link'),
    del = make('button', '', 'Delete');
  edit.onclick = () => {
    drafts.set(a.id, { comment: a.comment, purpose: a.purpose, base: a.comment });
    active = a.id;
    drawPanel();
    document.querySelector(`.card[data-id="${a.id}"] textarea`).focus();
  };
  copy.onclick = guard(async () => {
    await navigator.clipboard.writeText(location.origin + '/' + link(doc.path, a.id));
    say('Link copied. It works while the app is open in this browser.');
  });
  del.onclick = guard(async () => {
    await api('/api/delete', { id: a.id, rev: a.rev });
    active = null;
    await refresh();
    say('Deleted. A copy is in annotations/.trash.');
  });
  row.append(edit, copy, del);
  card.append(row);
  return card;
}

// ---- selection
function selected() {
  const s = getSelection();
  if (!doc || !s.rangeCount || s.isCollapsed) return null;
  const range = s.getRangeAt(0);
  return $('content').contains(range.commonAncestorContainer) ? range : null;
}

document.addEventListener('selectionchange', () => {
  if (!selected()) $('add').hidden = true;
});
function offer() {
  const range = selected(),
    add = $('add');
  const view = $('reader').getBoundingClientRect();
  if (!range || !range.toString().trim()) {
    add.hidden = true;
    return;
  }
  const rects = range.getClientRects(),
    r = rects[rects.length - 1];
  add.hidden = false;
  add.style.visibility = r.bottom < view.top || r.top > view.bottom ? 'hidden' : 'visible';
  add.style.left = Math.min(r.right, innerWidth - 130) + 'px';
  add.style.top = Math.min(r.bottom + 6, innerHeight - 44) + 'px';
}
document.addEventListener('mouseup', () => setTimeout(offer));
document.addEventListener('keyup', (e) => {
  if (e.shiftKey || e.key === 'Shift') offer();
});
$('reader').addEventListener('scroll', () => {
  if (!$('add').hidden) offer();
}); // images loading late also scroll the page

function annotate() {
  const range = selected();
  if (!range) return;
  if (pending && $('new-comment')?.value.trim() && !confirm('Discard the comment you have not saved?'))
    return;
  const source = toSource(range, $('content'));
  if (!source)
    return say(
      'This selection cannot be traced to the source. Start and end it on normal text, not on a footnote number.',
      true,
    );
  pending = {
    source,
    ranges: toRanges(...source, $('content')),
    text: range
      .toString()
      .replace(/\n{2,}/g, '\n')
      .trim(),
    values: { comment: '', purpose: 'highlighting' },
  };
  window.lastSelection = pending;
  getSelection().removeAllRanges();
  $('add').hidden = true;
  say('');
  paint();
  drawPanel();
  $('cards').scrollTop = 0;
  $('new-comment').focus();
}
$('add').onmousedown = (e) => e.preventDefault();
$('add').onclick = annotate;
document.addEventListener('keydown', (e) => {
  if (e.key === 'a' && !e.ctrlKey && !e.metaKey && !e.target.closest('input,textarea,select') && selected()) {
    e.preventDefault();
    annotate();
  }
});

$('content').addEventListener('click', (e) => {
  const href = e.target.closest('[data-href]')?.dataset.href;
  if (href && (e.ctrlKey || e.metaKey)) {
    window.open(href, '_blank', 'noopener,noreferrer');
    return;
  }
  if (selected()) return;
  for (const [id, ranges] of places)
    if (
      ranges.some((r) =>
        [...r.getClientRects()].some(
          (b) => e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom,
        ),
      )
    )
      return focus(id);
});

// ---- start
$('search').oninput = $('only').onchange = drawFiles;
addEventListener('beforeunload', (e) => {
  if (dirty()) e.preventDefault();
});
addEventListener(
  'focus',
  guard(async () => {
    if (!dirty() && !pending) await refresh();
  }),
); // pick up changes synced from another PC
const fromHash = async () => {
  const m = /^#([^/]+)(?:\/(a-[\w-]+))?$/.exec(location.hash);
  if (m) await open(decodeURIComponent(m[1]), m[2]);
};
addEventListener('hashchange', guard(fromHash));
guard(async () => {
  await loadIndex();
  await fromHash();
  window.ready = true;
})();
