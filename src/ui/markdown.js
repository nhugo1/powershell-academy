// A very small, safe Markdown subset for lesson text.
// Supported: paragraphs, blank-line separation, "- " bullet lists,
// ```fenced code```, `inline code` (also ``double backticks`` so a code span can hold a backtick), **bold**, *italic*.
// Everything is HTML-escaped BEFORE formatting is applied, so content
// can never inject markup.

export function escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

// Code spans, CommonMark style: a run of N backticks opens a span that the next run of exactly N closes,
// so ``a ` b`` can hold a single backtick. An unmatched run is left as plain text. (A scan, not a regex,
// so odd text can never make it slow.)
function takeCode(text, codes) {
  let out = '';
  let i = 0;
  while (i < text.length) {
    if (text[i] !== '`') { out += text[i++]; continue; }
    let n = 0;
    while (text[i + n] === '`') n++;
    let j = i + n, close = -1;
    while (j < text.length) {
      if (text[j] !== '`') { j++; continue; }
      let m = 0;
      while (text[j + m] === '`') m++;
      if (m === n) { close = j; break; }
      j += m;
    }
    if (close < 0 || close === i + n) { out += text.slice(i, i + n); i += n; continue; }
    let c = text.slice(i + n, close);
    if (c.length > 2 && c.startsWith(' ') && c.endsWith(' ')) c = c.slice(1, -1);
    codes.push('<code>' + c + '</code>');
    out += '\u0000' + (codes.length - 1) + '\u0000';
    i = close + n;
  }
  return out;
}

function inline(text) {
  // Pull inline code out first so its contents are not formatted, then format
  // bold/italic (which may wrap code), then put the code back.
  const codes = [];
  const withHolders = takeCode(escapeHtml(text), codes);
  return withHolders
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\*([^*]+)\*/g, '<em>$1</em>')
    .replace(/\u0000(\d+)\u0000/g, (_, n) => codes[+n]);
}

export function renderMarkdown(md) {
  const lines = String(md ?? '').split('\n');
  const out = [];
  let para = [];
  let list = null;
  let code = null;

  const flushPara = () => { if (para.length) { out.push('<p>' + inline(para.join(' ')) + '</p>'); para = []; } };
  let listTag = 'ul';
  const flushList = () => { if (list) { out.push(`<${listTag}>` + list.map((li) => '<li>' + inline(li) + '</li>').join('') + `</${listTag}>`); list = null; } };

  for (const line of lines) {
    if (code !== null) {
      if (line.trim().startsWith('```')) { out.push('<pre class="code"><code>' + escapeHtml(code.join('\n')) + '</code></pre>'); code = null; }
      else code.push(line);
      continue;
    }
    if (line.trim().startsWith('```')) { flushPara(); flushList(); code = []; continue; }
    // "- item" bullets and "1. item" numbered lists
    const li = /^\s*(- |\d+\. )/.exec(line);
    if (li) {
      const tag = li[1] === '- ' ? 'ul' : 'ol';
      if (list && tag !== listTag) flushList();
      flushPara();
      listTag = tag;
      (list ||= []).push(line.slice(li[0].length));
      continue;
    }
    if (!line.trim()) { flushPara(); flushList(); continue; }
    flushList();
    para.push(line.trim());
  }
  if (code !== null) out.push('<pre class="code"><code>' + escapeHtml(code.join('\n')) + '</code></pre>');
  flushPara();
  flushList();
  return out.join('');
}

/** Returns a <div> with rendered markdown. */
export function mdBlock(md, cls = 'md') {
  const div = document.createElement('div');
  div.className = cls;
  div.innerHTML = renderMarkdown(md);
  return div;
}
