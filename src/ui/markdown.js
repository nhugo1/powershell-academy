// A very small, safe Markdown subset for lesson text.
// Supported: paragraphs, blank-line separation, "- " bullet lists,
// ```fenced code```, `inline code`, **bold**, *italic*.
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

function inline(text) {
  // Split out inline code first so its contents are not formatted.
  return escapeHtml(text)
    .split(/(`[^`]+`)/g)
    .map((part) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 1) {
        return '<code>' + part.slice(1, -1) + '</code>';
      }
      return part
        .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
        .replace(/\*([^*]+)\*/g, '<em>$1</em>');
    })
    .join('');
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
