import { FormEvent, useState } from 'react';
import { FileText, Link2, X } from 'lucide-react';
import { SummaryDepth } from '../types/news';

interface UrlSummarizerModalProps {
  isOpen: boolean;
  onClose: () => void;
  onSubmit: (payload: { url?: string; text?: string; title?: string; depth: SummaryDepth }) => void;
}

export function UrlSummarizerModal({ isOpen, onClose, onSubmit }: UrlSummarizerModalProps) {
  const [mode, setMode] = useState<'url' | 'text'>('url');
  const [url, setUrl] = useState('');
  const [title, setTitle] = useState('');
  const [text, setText] = useState('');
  const [depth, setDepth] = useState<SummaryDepth>('standard');
  const [validationError, setValidationError] = useState<string | null>(null);

  if (!isOpen) return null;

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setValidationError(null);

    if (mode === 'url') {
      const trimmedUrl = url.trim();
      if (!trimmedUrl) {
        setValidationError('Please enter an article URL.');
        return;
      }
      try {
        const parsed = new URL(trimmedUrl);
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
          throw new Error('Invalid protocol');
        }
      } catch {
        setValidationError('Enter a valid URL starting with https:// or http://');
        return;
      }
      onSubmit({ url: trimmedUrl, title: title.trim() || undefined, depth });
      onClose();
      return;
    }

    const trimmedText = text.trim();
    if (trimmedText.length < 80) {
      setValidationError('Paste at least a paragraph of article text (80+ characters).');
      return;
    }
    onSubmit({ text: trimmedText, title: title.trim() || undefined, depth });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="custom-summarizer-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-[#E5E0D5] bg-[#FBF9F5] p-6 shadow-xl sm:p-8">
        <div className="flex items-start justify-between gap-4 border-b border-[#E5E0D5] pb-4">
          <div>
            <h2
              id="custom-summarizer-title"
              className="font-serif text-2xl font-semibold text-[#1C1917]"
            >
              Summarize Any Article
            </h2>
            <p className="mt-1 text-sm text-[#57534E]">
              Paste a news link or full article text to generate an editorial brief.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close modal"
            className="inline-flex h-10 w-10 items-center justify-center rounded-md text-[#57534E] transition-colors hover:bg-[#EFEAE0] hover:text-[#1C1917]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 inline-flex rounded-lg border border-[#E5E0D5] bg-[#F3EFE6] p-1">
          <button
            type="button"
            onClick={() => {
              setMode('url');
              setValidationError(null);
            }}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'url'
                ? 'bg-[#FFFFFF] text-[#1C1917] shadow-xs'
                : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <Link2 className="h-3.5 w-3.5" />
            Article URL
          </button>
          <button
            type="button"
            onClick={() => {
              setMode('text');
              setValidationError(null);
            }}
            className={`inline-flex items-center gap-2 rounded-md px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              mode === 'text'
                ? 'bg-[#FFFFFF] text-[#1C1917] shadow-xs'
                : 'text-[#57534E] hover:text-[#1C1917]'
            }`}
          >
            <FileText className="h-3.5 w-3.5" />
            Paste Text
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-4">
          {mode === 'url' ? (
            <div>
              <label htmlFor="article-url-input" className="block text-xs font-semibold text-[#44403C]">
                Article Web Address
              </label>
              <input
                id="article-url-input"
                type="url"
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                placeholder="https://www.bbc.com/news/..."
                className="mt-1.5 min-h-[44px] w-full rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#1E3A8A] focus:outline-none"
                autoFocus
              />
            </div>
          ) : (
            <>
              <div>
                <label htmlFor="article-title-input" className="block text-xs font-semibold text-[#44403C]">
                  Headline (optional)
                </label>
                <input
                  id="article-title-input"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Optional article headline"
                  className="mt-1.5 min-h-[44px] w-full rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>
              <div>
                <label htmlFor="article-text-input" className="block text-xs font-semibold text-[#44403C]">
                  Article Body
                </label>
                <textarea
                  id="article-text-input"
                  rows={6}
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  placeholder="Paste the full text of any news article or report..."
                  className="mt-1.5 w-full rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3.5 py-2.5 text-sm leading-relaxed text-[#1C1917] placeholder:text-[#78716C] focus:border-[#1E3A8A] focus:outline-none"
                  autoFocus
                />
              </div>
            </>
          )}

          <div>
            <span className="block text-xs font-semibold text-[#44403C]">Summary Length</span>
            <div className="mt-1.5 grid grid-cols-3 gap-2">
              {(
                [
                  { value: 'brief', label: 'Brief', hint: '3 quick bullets' },
                  { value: 'standard', label: 'Standard', hint: 'Key points + context' },
                  { value: 'deep', label: 'Deep Dive', hint: 'Full analytical brief' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setDepth(opt.value)}
                  className={`rounded-md border px-3 py-2 text-left transition-colors ${
                    depth === opt.value
                      ? 'border-[#1E3A8A] bg-[#1E3A8A]/5 text-[#1C1917]'
                      : 'border-[#E5E0D5] bg-[#FFFFFF] text-[#57534E] hover:border-[#D6CEBE]'
                  }`}
                >
                  <div className="text-xs font-semibold text-[#1C1917]">{opt.label}</div>
                  <div className="text-[11px] text-[#57534E]">{opt.hint}</div>
                </button>
              ))}
            </div>
          </div>

          {validationError && (
            <p className="text-xs font-medium text-[#9A3412]">{validationError}</p>
          )}

          <div className="flex items-center justify-end gap-3 border-t border-[#E5E0D5] pt-4">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] rounded-md px-4 py-2 text-xs font-medium text-[#57534E] transition-colors hover:text-[#1C1917]"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="min-h-[40px] rounded-md bg-[#1C1917] px-5 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524]"
            >
              Generate Brief
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
