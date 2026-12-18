import { ChangeDetectionStrategy, Component, computed, input, signal } from '@angular/core';
import { aiChatLinks } from './ai-links';

/**
 * The "Ask AI about this …" row: deep links that open ChatGPT / Claude /
 * Gemini (AI Mode) / Grok with the page's prompt prefilled, plus a "Copy
 * prompt" button for apps that can't be prefilled by URL (notably the Gemini
 * app) or for pasting into anything else.
 */
@Component({
  selector: 'app-ask-ai',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <div class="ask-ai">
      <span class="ask-label">{{ label() }}</span>
      @for (a of links(); track a.name) {
        <a [href]="a.url" target="_blank" rel="noopener" [title]="a.note">{{ a.name }}</a>
      }
      <button
        type="button"
        class="copy"
        [class.copied]="copied()"
        (click)="copyPrompt()"
        title="Copy the prompt to paste into any AI app"
      >
        {{ copied() ? 'Copied ✓' : 'Copy prompt' }}
      </button>
    </div>
  `,
  styles: [
    `
      .ask-ai {
        display: flex;
        align-items: baseline;
        gap: 0.7rem;
        flex-wrap: wrap;
        font-size: 0.82rem;
        margin-bottom: 0.8rem;
      }
      .ask-label {
        color: var(--faint);
      }
      .ask-ai a {
        color: var(--muted);
        text-decoration: underline;
        text-decoration-style: dotted;
        text-underline-offset: 2px;
      }
      .ask-ai a:hover {
        color: var(--accent);
      }
      .copy {
        border: none;
        background: none;
        padding: 0;
        font: inherit;
        cursor: pointer;
        color: var(--muted);
        text-decoration: underline;
        text-decoration-style: dotted;
        text-underline-offset: 2px;
      }
      .copy:hover {
        color: var(--accent);
      }
      .copy.copied {
        color: var(--accent);
        text-decoration: none;
        cursor: default;
      }
    `,
  ],
})
export class AskAi {
  /** e.g. "Ask AI about this mission:" */
  readonly label = input.required<string>();
  /** The full question the links prefill and the copy button copies. */
  readonly prompt = input.required<string>();

  readonly links = computed(() => aiChatLinks(this.prompt()));
  readonly copied = signal(false);

  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  async copyPrompt(): Promise<void> {
    const text = this.prompt();
    let ok = false;
    try {
      // Absent over plain http on the Tailscale address (not a secure
      // context), so fall through to the execCommand path there.
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
        ok = true;
      }
    } catch {
      ok = false;
    }
    if (!ok) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.setAttribute('readonly', '');
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      try {
        ok = document.execCommand('copy');
      } catch {
        ok = false;
      }
      ta.remove();
    }
    if (ok) {
      this.copied.set(true);
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => this.copied.set(false), 1500);
    }
  }
}
