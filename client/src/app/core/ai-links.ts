export interface AiLink {
  name: string;
  url: string;
  /** Extra context shown as a tooltip (e.g. prefill limitations). */
  note: string;
}

/**
 * "Ask an AI about this" deep links. ChatGPT, Claude, and Grok accept a
 * prefilled prompt via URL. The Gemini app has NO prompt URL at all (a
 * long-requested feature Google hasn't shipped), so the Gemini-powered
 * answer comes via Google Search's AI Mode (udm=50), which does take a query.
 */
export function aiChatLinks(prompt: string): AiLink[] {
  const q = encodeURIComponent(prompt);
  return [
    { name: 'ChatGPT', url: `https://chatgpt.com/?q=${q}`, note: 'Opens ChatGPT with the question prefilled' },
    { name: 'Claude', url: `https://claude.ai/new?q=${q}`, note: 'Opens Claude with the question prefilled' },
    { name: 'Gemini (AI Mode)', url: `https://www.google.com/search?udm=50&q=${q}`, note: 'Opens Google AI Mode (Gemini-powered) with the question — the Gemini app itself has no prompt URL' },
    { name: 'Grok', url: `https://grok.com/?q=${q}`, note: 'Opens Grok with the question prefilled' },
  ];
}
