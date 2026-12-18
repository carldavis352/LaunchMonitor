import { marked, type Tokens } from 'marked';
import DOMPurify from 'dompurify';

/**
 * Markdown -> sanitized HTML for briefing and note bodies:
 * gfm + `==highlight==`, sanitized before hitting [innerHTML] so an AI- or
 * hand-written file can never inject script.
 */

interface HighlightToken extends Tokens.Generic {
  type: 'highlight';
  text: string;
  tokens: Tokens.Generic[];
}

// `==text==` -> <mark>text</mark>, with inline markdown still parsed inside.
const highlightExtension = {
  name: 'highlight',
  level: 'inline' as const,
  start(src: string): number | undefined {
    const i = src.indexOf('==');
    return i < 0 ? undefined : i;
  },
  tokenizer(this: { lexer: { inlineTokens(s: string): Tokens.Generic[] } }, src: string) {
    const m = /^==(?=\S)([\s\S]*?\S)==/.exec(src);
    if (!m) return undefined;
    const token: HighlightToken = {
      type: 'highlight',
      raw: m[0],
      text: m[1],
      tokens: this.lexer.inlineTokens(m[1]),
    };
    return token;
  },
  renderer(this: { parser: { parseInline(t: Tokens.Generic[]): string } }, token: Tokens.Generic) {
    return `<mark>${this.parser.parseInline((token as HighlightToken).tokens)}</mark>`;
  },
};

marked.use({
  gfm: true,
  breaks: true,
  extensions: [highlightExtension],
});

/**
 * A briefing's summary: the body between the `# ` title line and the first
 * `## ` section heading (the whole body when there is no title). Mirrors the
 * server's email extractor so the list, the emails, and the briefing page
 * all lead with the same paragraphs.
 */
export function briefingSummary(body: string | null | undefined): string {
  if (!body) return '';
  const lines = body.split(/\r?\n/);
  const h1 = lines.findIndex((l) => /^#\s+/.test(l.trim()));
  const out: string[] = [];
  for (const line of lines.slice(h1 === -1 ? 0 : h1 + 1)) {
    if (/^##\s+/.test(line.trim())) break;
    out.push(line);
  }
  return out.join('\n').trim();
}

export function renderMarkdown(md: string | null | undefined): string {
  const raw = marked.parse(md ?? '', { async: false }) as string;
  return DOMPurify.sanitize(raw, {
    ADD_TAGS: ['mark', 'u'],
    ADD_ATTR: ['target', 'rel'],
  });
}
