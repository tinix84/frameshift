// Render Markdown to DOM nodes and remember where each displayed character sits in the source.
import { unified } from 'unified';
import remarkParse from 'remark-parse';
import remarkGfm from 'remark-gfm';
import remarkRehype from 'remark-rehype';

let loadAsset = () => Promise.reject(); // image file name -> address the browser can show
export const useAssets = (load) => {
  loadAsset = load;
};

const maps = new WeakMap(); // Text node -> [start, end) source offsets per character

// Align rendered characters with source characters. Only known Markdown syntax may be skipped.
function align(value, src, from, to, kind) {
  const out = new Int32Array(value.length * 2);
  let p = from,
    lineStart = false;
  if (kind === 'code') {
    while (src[p] === '`') p++;
  }
  if (kind === 'fence') {
    while (p < to && src[p] !== '\n') p++;
    p++;
    lineStart = true;
  }
  if (kind === 'indent') p = skipIndent(src, p, to);
  const dec = document.createElement('textarea');
  for (let i = 0; i < value.length; i++) {
    const c = value[i];
    for (;;) {
      if (p >= to) {
        // the renderer may add spaces at the very end
        if (i && !value.slice(i).trim()) {
          for (; i < value.length; i++) {
            out[2 * i] = out[2 * i + 1] = p;
          }
          return out;
        }
        return null;
      }
      if (c === '\n' && src[p] === '\r' && src[p + 1] === '\n') {
        out[2 * i] = p;
        out[2 * i + 1] = p + 2;
        p += 2;
        break;
      }
      if (kind === 'text' && src[p] === '\\' && src[p + 1] === c && /[!-/:-@[-`{-~]/.test(c)) {
        out[2 * i] = p;
        out[2 * i + 1] = p + 2;
        p += 2;
        break;
      }
      if (kind === 'text' && src[p] === '&') {
        const m = /^&(#x[0-9a-f]+|#\d+|\w+);/i.exec(src.slice(p, p + 40));
        if (m) {
          dec.innerHTML = m[0];
          const d = dec.value;
          if (d !== m[0] && value.startsWith(d, i)) {
            for (let k = 0; k < d.length; k++) {
              out[2 * (i + k)] = p;
              out[2 * (i + k) + 1] = p + m[0].length;
            }
            p += m[0].length;
            i += d.length - 1;
            break;
          }
        }
      }
      if (kind === 'code' && c === ' ' && /[\r\n]/.test(src[p])) {
        out[2 * i] = p;
        out[2 * i + 1] = p + 1;
        p++;
        lineStart = true;
        break;
      }
      if (src[p] === c && !(lineStart && kind === 'text' && /[ \t>]/.test(c))) {
        out[2 * i] = p;
        out[2 * i + 1] = p + 1;
        p++;
        break;
      }
      const nextIsBreak = /^[ \t]*\r?\n/.test(src.slice(p, p + 80));
      if (lineStart && /[ \t>]/.test(src[p])) {
        p++;
        continue;
      }
      if ((c === '\n' && nextIsBreak && /[ \t]/.test(src[p])) || (kind === 'code' && src[p] === ' ')) {
        p++;
        continue;
      }
      if (kind === 'text' && src[p] === '\\' && src[p + 1] === '|') {
        p++;
        continue;
      }
      return null;
    }
    lineStart = c === '\n';
    if (lineStart && kind === 'indent') p = skipIndent(src, p, to);
  }
  return out;
}

function skipIndent(src, p, to) {
  let col = 0;
  while (p < to && col < 4 && /[ \t]/.test(src[p])) {
    col = src[p] === '\t' ? 4 : col + 1;
    p++;
  }
  return p;
}

const handlers = {
  html(state, node) {
    // inline tags are hidden, HTML blocks are shown as their source
    if (!node.block)
      return /^<br\b/i.test(node.value)
        ? { type: 'element', tagName: 'br', properties: {}, children: [] }
        : undefined;
    return {
      type: 'element',
      tagName: 'pre',
      properties: {},
      position: node.position,
      children: [{ type: 'text', value: node.value, data: { literal: true }, position: node.position }],
    };
  },
  code(state, node) {
    return {
      type: 'element',
      tagName: 'pre',
      properties: {},
      position: node.position,
      children: [
        {
          type: 'element',
          tagName: 'code',
          properties: {},
          data: { fence: /^[ \t>]*[`~]{3}/.test(node.srcHead || '```') },
          position: node.position,
          children: [{ type: 'text', value: node.value }],
        },
      ],
    };
  },
};

const EMBED = /(!\[\[[^\]\n]+\]\]|\[\[[^\]\n]+\]\])/;
const IMAGE = /\.(webp|jpe?g|png|gif|avif|svg)$/i;

function put(parent, value, map) {
  const node = document.createTextNode(value);
  parent.append(node);
  if (map) maps.set(node, map);
}

function image(parent, target, alt) {
  const name = decodeURIComponentSafe(target.split('|')[0].trim()).split('/').pop();
  if (/^https?:/i.test(target) || !IMAGE.test(name)) {
    const box = document.createElement('span');
    box.className = 'missing';
    box.dataset.label = /^https?:/i.test(target) ? 'Web image, not loaded' : 'Embedded file: ' + name;
    parent.append(box);
    return;
  }
  const img = document.createElement('img');
  img.draggable = false;
  img.alt = alt || '';
  const fail = () => {
    const box = document.createElement('span');
    box.className = 'missing';
    box.dataset.label = 'Image not found: ' + name;
    img.replaceWith(box);
  };
  img.onerror = fail;
  loadAsset(name).then((address) => (img.src = address), fail);
  parent.append(img);
}

const decodeURIComponentSafe = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

function text(parent, value, map, plain) {
  if (plain || !map || !EMBED.test(value)) {
    put(parent, value, map);
    return;
  }
  let at = 0;
  for (const piece of value.split(EMBED)) {
    const slice = (a, b) => map.slice(2 * (at + a), 2 * (at + b));
    if (piece.startsWith('![[') && EMBED.test(piece)) image(parent, piece.slice(3, -2));
    else if (piece.startsWith('[[') && EMBED.test(piece)) {
      const bar = piece.indexOf('|'),
        from = bar > 0 ? bar + 1 : 2;
      const link = document.createElement('span');
      link.className = 'wikilink';
      link.title = piece.slice(2, bar > 0 ? bar : -2);
      parent.append(link);
      put(link, piece.slice(from, -2), slice(from, piece.length - 2));
    } else if (piece) put(parent, piece, slice(0, piece.length));
    at += piece.length;
  }
}

function build(node, parent, base, src, inherited) {
  if (node.type === 'root') {
    node.children.forEach((n) => build(n, parent, base, src, null));
    return;
  }
  if (node.type === 'text') {
    if (!node.value.trim() && !node.position) {
      put(parent, node.value);
      return;
    }
    const pos = node.position || inherited?.pos;
    const kind = node.data?.literal ? 'literal' : inherited?.kind || 'text';
    const map = pos && align(node.value, src, base + pos.start.offset, base + pos.end.offset, kind);
    text(parent, node.value, map, kind !== 'text');
    return;
  }
  if (node.type !== 'element') return;
  if (node.tagName === 'input') {
    const box = document.createElement('span');
    box.className = 'check';
    box.dataset.on = node.properties?.checked ? '1' : '';
    parent.append(box);
    return;
  }
  if (node.tagName === 'img') {
    image(parent, node.properties.src || '', node.properties.alt);
    return;
  }
  const link = node.tagName === 'a';
  const el = document.createElement(link ? 'span' : node.tagName);
  if (link) {
    // not a real link, because dragging one would start a drag instead of a selection
    const href = String(node.properties?.href || '');
    el.className = 'link';
    if (/^https?:/i.test(href)) {
      el.dataset.href = href;
      el.title = href + '\nCtrl+click to open';
    }
  }
  if (node.properties?.align) el.style.textAlign = node.properties.align;
  if (node.tagName === 'ol' && node.properties?.start) el.start = node.properties.start;
  parent.append(el);
  let next = inherited;
  if (node.tagName === 'code')
    next = { kind: node.data ? (node.data.fence ? 'fence' : 'indent') : 'code', pos: node.position };
  node.children.forEach((n) => build(n, el, base, src, next));
}

export async function render(src, container) {
  const front = /^\ufeff?---\r?\n[\s\S]*?\r?\n---[ \t]*(\r?\n|$)/.exec(src);
  const base = front ? front[0].length : 0;
  const tree = unified().use(remarkParse).use(remarkGfm, { singleTilde: false }).parse(src.slice(base));
  const walk = (n, p) => {
    if (n.type === 'html') n.block = !['paragraph', 'heading', 'tableCell'].includes(p.type);
    if (n.type === 'code')
      n.srcHead = src.slice(base + n.position.start.offset, base + n.position.start.offset + 6);
    n.children?.forEach((c) => walk(c, n));
  };
  walk(tree, tree);
  const html = await unified().use(remarkRehype, { handlers }).run(tree);
  container.replaceChildren();
  build(html, container, base, src, null);
}

// Answers are shown between the lines of the source, and are not part of it.
const source = (node) => (node.nodeType === 3 ? NodeFilter.FILTER_ACCEPT : node.classList.contains('answers') ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP);
const textNodes = (root) => {
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, source),
    out = [];
  for (let n = w.nextNode(); n; n = w.nextNode()) out.push(n);
  return out;
};

// Displayed selection -> [start, end) in the source, or null when it cannot be traced.
export function toSource(range, root) {
  let start = -1,
    end = -1,
    bad = false,
    gap = false;
  for (const node of textNodes(root)) {
    if (!range.intersectsNode(node)) continue;
    const a = node === range.startContainer ? range.startOffset : 0,
      b = node === range.endContainer ? range.endOffset : node.length;
    if (a >= b || !node.data.slice(a, b).trim()) continue;
    const map = maps.get(node);
    if (!map) {
      if (start < 0) bad = true;
      else gap = true;
      continue;
    } // generated text, such as a footnote number
    let i = a,
      j = b;
    while (!node.data[i].trim()) i++;
    while (!node.data[j - 1].trim()) j--;
    if (start < 0) start = map[2 * i];
    else if (map[2 * i] < end) bad = true; // shown out of source order
    end = map[2 * j - 1];
    gap = false;
  }
  return bad || gap || start < 0 ? null : [start, end];
}

// Source [start, end) -> one DOM range per text node.
export function toRanges(start, end, root) {
  const out = [];
  let between = []; // generated text inside the passage, such as footnote numbers
  for (const node of textNodes(root)) {
    const map = maps.get(node);
    if (!map) {
      if (out.length && node.data.trim()) between.push(node);
      continue;
    }
    let first = -1,
      last = -1;
    for (let i = 0; i < node.length; i++)
      if (map[2 * i] >= start && map[2 * i + 1] <= end && map[2 * i + 1] > map[2 * i]) {
        if (first < 0) first = i;
        last = i;
      }
    if (first < 0) continue;
    for (const extra of between) {
      const r = document.createRange();
      r.selectNodeContents(extra);
      out.push(r);
    }
    between = [];
    const range = document.createRange();
    range.setStart(node, first);
    range.setEnd(node, last + 1);
    out.push(range);
  }
  return out;
}
