// 마크다운 → HTML (글을 저장할 때 한 번 만들어 D1에 담음)
// 옵시디언 문법: [[글|별칭#제목]] · ![[사진.png]] · > [!note] 제목
// [[링크]]는 여기서 주소를 정하지 않고 표시만 해 둠 → 화면에 보일 때 그때의 글 목록으로 주소를 찾음
import { Marked } from 'marked';
import { createHighlighterCore } from 'shiki/core';
import { createJavaScriptRegexEngine } from 'shiki/engine/javascript';
import { slugify } from './slug.mjs';

// 코드 색: 자주 쓰는 언어만 (Worker 크기를 줄이려고)
const LANGS = {
  rust: () => import('shiki/langs/rust.mjs'),
  java: () => import('shiki/langs/java.mjs'),
  kotlin: () => import('shiki/langs/kotlin.mjs'),
  typescript: () => import('shiki/langs/typescript.mjs'),
  javascript: () => import('shiki/langs/javascript.mjs'),
  tsx: () => import('shiki/langs/tsx.mjs'),
  sql: () => import('shiki/langs/sql.mjs'),
  bash: () => import('shiki/langs/bash.mjs'),
  json: () => import('shiki/langs/json.mjs'),
  yaml: () => import('shiki/langs/yaml.mjs'),
  toml: () => import('shiki/langs/toml.mjs'),
  go: () => import('shiki/langs/go.mjs'),
  python: () => import('shiki/langs/python.mjs'),
  html: () => import('shiki/langs/html.mjs'),
  css: () => import('shiki/langs/css.mjs'),
  diff: () => import('shiki/langs/diff.mjs')
};
const ALIAS = { rs: 'rust', ts: 'typescript', js: 'javascript', sh: 'bash', shell: 'bash', zsh: 'bash', yml: 'yaml', py: 'python', kt: 'kotlin' };

let highlighter;
const getHighlighter = () => (highlighter ??= createHighlighterCore({
  themes: [import('shiki/themes/github-light.mjs'), import('shiki/themes/github-dark.mjs')],
  langs: Object.values(LANGS).map((f) => f()),
  engine: createJavaScriptRegexEngine({ forgiving: true })
}));

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * @param {string} md
 * @param {{ media?: (name: string) => string }} [opt]  media: ![[사진]] 의 파일 이름 → 주소
 * @returns {Promise<{ html: string, headings: { depth: number, slug: string, text: string }[], chars: number }>}
 */
export async function renderMarkdown(md, opt = {}) {
  const hl = await getHighlighter();
  const headings = [];
  const used = new Map();
  const media = opt.media ?? ((name) => `/media/${encodeURIComponent(name)}`);

  const src = String(md ?? '').replace(/\r\n/g, '\n');

  // 옵시디언 문법: ![[사진]] · [[글 링크]] · ==형광펜== · %%주석%%
  // marked 확장으로 처리 → 코드 블록 · 인라인 코드 안의 글자는 건드리지 않음
  const inline = (name, start, re, render) => ({
    name, level: 'inline',
    start: (s) => { const i = s.indexOf(start); return i < 0 ? undefined : i; },
    tokenizer(s) { const m = re.exec(s); if (m) return { type: name, raw: m[0], m: [...m], tokens: name === 'highlight' ? this.lexer.inlineTokens(m[1]) : [] }; },
    renderer: render
  });
  const extensions = [
    inline('embed', '![[', /^!\[\[([^\]|\n]+?)(?:\|([^\]\n]*))?\]\]/, (t) => `<img src="${esc(media(t.m[1].trim()))}" alt="${esc(t.m[2] ?? '')}" loading="lazy" decoding="async">`),
    inline('wikilink', '[[', /^\[\[([^\]|#\n]+?)?(?:#([^\]|\n]+?))?(?:\|([^\]\n]+?))?\]\]/, (t) => {
      const [, target = '', hash = '', alias] = t.m;
      const label = alias ?? (target || hash);
      return `<a class="wikilink" href="#wl:${encodeURIComponent(target.trim())}${hash ? ':' + encodeURIComponent(slugify(hash)) : ''}">${esc(label.trim())}</a>`;
    }),
    inline('highlight', '==', /^==(?=\S)([^\n]*?\S)==(?!=)/, function (t) { return `<mark>${this.parser.parseInline(t.tokens)}</mark>`; }),
    inline('comment', '%%', /^%%[\s\S]*?%%/, () => '')
  ];

  const marked = new Marked({
    gfm: true,
    // 옵시디언 · 편집기처럼 줄을 바꾸면 사이트에서도 줄이 바뀜
    breaks: true,
    extensions,
    renderer: {
      heading({ tokens, depth }) {
        const text = this.parser.parseInline(tokens);
        const plain = text.replace(/<[^>]+>/g, '');
        let slug = slugify(plain) || 'section';
        const n = used.get(slug) ?? 0;
        used.set(slug, n + 1);
        if (n) slug += `-${n}`;
        headings.push({ depth, slug, text: plain });
        return `<h${depth} id="${esc(slug)}">${text}</h${depth}>\n`;
      },
      code({ text, lang }) {
        const name = (lang ?? '').trim().split(/\s/)[0].toLowerCase();
        const l = ALIAS[name] ?? name;
        if (l && LANGS[l]) {
          return hl.codeToHtml(text, { lang: l, themes: { light: 'github-light', dark: 'github-dark' }, defaultColor: false }) + '\n';
        }
        return `<pre class="astro-code"><code>${esc(text)}</code></pre>\n`;
      },
      blockquote({ tokens }) {
        // > [!type] 제목  → 콜아웃
        const first = tokens[0];
        const m = first?.type === 'paragraph' && /^\[!(\w+)\][+-]?[ \t]*([^\n]*)\n?/.exec(first.raw);
        if (m) {
          const type = m[1].toLowerCase();
          const rest = first.raw.slice(m[0].length);
          const body = this.parser.parse([...(rest.trim() ? marked.lexer(rest) : []), ...tokens.slice(1)]);
          const title = m[2] ? `<p class="callout-title">${esc(m[2])}</p>` : `<p class="callout-title">${esc(type)}</p>`;
          return `<blockquote class="callout callout-${esc(type)}">${title}${body}</blockquote>\n`;
        }
        return `<blockquote>${this.parser.parse(tokens)}</blockquote>\n`;
      },
      link({ href, title, tokens }) {
        const text = this.parser.parseInline(tokens);
        return `<a href="${esc(href)}"${title ? ` title="${esc(title)}"` : ''}>${text}</a>`;
      },
      image({ href, title, text }) {
        return `<img src="${esc(href)}" alt="${esc(text)}"${title ? ` title="${esc(title)}"` : ''} loading="lazy" decoding="async">`;
      }
    }
  });

  const html = await marked.parse(src);
  const chars = src.replace(/```[\s\S]*?```/g, '').length;
  return { html, headings, chars };
}

/**
 * [[링크]] 표시를 실제 주소로. find(이름) → 주소 또는 null
 * @param {string} html
 * @param {(name: string) => string | null} find
 */
export function resolveWikilinks(html, find) {
  return html.replace(/<a class="wikilink" href="#wl:([^":]*)(?::([^"]*))?">([\s\S]*?)<\/a>/g, (_, target, hash, label) => {
    const name = decodeURIComponent(target);
    const h = hash ? '#' + decodeURIComponent(hash) : '';
    if (!name) return `<a class="wikilink" href="${h}">${label}</a>`;
    const url = find(name);
    return url ? `<a class="wikilink" href="${url}${h}">${label}</a>` : `<em class="wikilink-missing" title="아직 없는 글">${label}</em>`;
  });
}
