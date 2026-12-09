import { FormEvent, useState } from 'react';
import {
  ArrowLeft,
  ArrowUpRight,
  Bookmark,
  Check,
  Copy,
  Info,
  Loader2,
  Send,
} from 'lucide-react';
import { ArticleSummary, NewsArticle, SummaryDepth } from '../types/news';
import { formatRelativeTime } from '../utils/editorialImages';
import { safeReadJson } from '../utils/safeFetchJson';
import { ArticleImage } from './ArticleImage';

interface BriefReaderProps {
  article: NewsArticle;
  summary: ArticleSummary | null;
  isLoading: boolean;
  error: string | null;
  depth: SummaryDepth;
  isSaved: boolean;
  onChangeDepth: (depth: SummaryDepth) => void;
  onToggleSave: () => void;
  onRetry: () => void;
  onBack: () => void;
}

interface QaTurn {
  question: string;
  answer: string;
}

const DEPTH_OPTIONS: Array<{ value: SummaryDepth; label: string }> = [
  { value: 'brief', label: 'Brief' },
  { value: 'standard', label: 'Standard' },
  { value: 'deep', label: 'Deep Dive' },
];

export function BriefReader({
  article,
  summary,
  isLoading,
  error,
  depth,
  isSaved,
  onChangeDepth,
  onToggleSave,
  onRetry,
  onBack,
}: BriefReaderProps) {
  const [copied, setCopied] = useState(false);
  const [question, setQuestion] = useState('');
  const [qaHistory, setQaHistory] = useState<QaTurn[]>([]);
  const [qaLoading, setQaLoading] = useState(false);
  const [qaError, setQaError] = useState<string | null>(null);

  const handleCopyBrief = async () => {
    if (!summary) return;
    const text = [
      summary.headline,
      `Source: ${article.source}`,
      '',
      summary.executiveTakeaway,
      '',
      'Key Takeaways:',
      ...summary.keyPoints.map((pt, idx) => `${idx + 1}. ${pt}`),
      '',
      `Why It Matters: ${summary.whyItMatters}`,
      article.url ? `Original: ${article.url}` : '',
    ]
      .filter(Boolean)
      .join('\n');

    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      // Clipboard denied silently
    }
  };

  const handleAskQuestion = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = question.trim();
    if (!trimmed || !summary || qaLoading) return;

    setQaLoading(true);
    setQaError(null);
    try {
      const res = await fetch('/api/ask', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          articleTitle: summary.headline || article.title,
          articleContext:
            summary.articleContext ||
            [summary.executiveTakeaway, ...summary.keyPoints, summary.whyItMatters].join('\n'),
          question: trimmed,
        }),
      });
      const data = await safeReadJson<{ answer?: string; error?: string }>(res);
      if (!res.ok || !data.answer) {
        throw new Error(data.error || 'Could not answer your question right now.');
      }
      setQaHistory((prev) => [...prev, { question: trimmed, answer: data.answer! }]);
      setQuestion('');
    } catch (err) {
      setQaError(err instanceof Error ? err.message : 'Unable to answer right now.');
    } finally {
      setQaLoading(false);
    }
  };

  return (
    <article className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-8 flex flex-wrap items-center justify-between gap-4 border-b border-[#E5E0D5] pb-4">
        <button
          type="button"
          onClick={onBack}
          className="inline-flex min-h-[40px] items-center gap-2 text-sm font-medium text-[#44403C] transition-colors hover:text-[#1C1917] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] whitespace-nowrap shrink-0"
        >
          <ArrowLeft className="h-4 w-4" />
          Back to Front Page
        </button>

        <div className="flex items-center gap-3">
          <div
            className="inline-flex items-center gap-1 rounded-lg border border-[#E5E0D5] bg-[#F3EFE6] p-1"
            role="group"
            aria-label="Summary depth"
          >
            {DEPTH_OPTIONS.map((option) => (
              <button
                key={option.value}
                type="button"
                disabled={isLoading}
                onClick={() => onChangeDepth(option.value)}
                className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                  depth === option.value
                    ? 'bg-[#FFFFFF] text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {option.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="grid grid-cols-1 gap-10 lg:grid-cols-12">
        {/* 70% Reading Column */}
        <div className="lg:col-span-8">
          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
            <span className="font-semibold text-[#9A3412]">{article.category}</span>
            <span aria-hidden="true">·</span>
            <span>{article.source}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">{formatRelativeTime(article.publishedAt)}</span>
          </div>

          <h1 className="font-serif text-3xl font-semibold leading-tight tracking-tight text-[#1C1917] sm:text-4xl [text-wrap:balance]">
            {summary?.headline || article.title}
          </h1>

          {article.url && (
            <div className="mt-4 mb-8 overflow-hidden rounded-lg border border-[#E5E0D5]">
              <ArticleImage
                src={article.imageUrl}
                category={article.category}
                alt={article.title}
                className="h-56 w-full sm:h-72"
              />
            </div>
          )}

          {isLoading ? (
            <div className="space-y-6 py-4" aria-live="polite">
              <div className="flex items-center gap-3 text-sm font-medium text-[#1E3A8A]">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>Distilling editorial brief...</span>
              </div>
              <div className="space-y-3">
                <div className="h-4 w-full animate-pulse rounded bg-[#EBE6DF]" />
                <div className="h-4 w-11/12 animate-pulse rounded bg-[#EBE6DF]" />
                <div className="h-4 w-4/5 animate-pulse rounded bg-[#EBE6DF]" />
              </div>
              <div className="space-y-3 pt-4">
                <div className="h-4 w-3/4 animate-pulse rounded bg-[#EBE6DF]" />
                <div className="h-4 w-5/6 animate-pulse rounded bg-[#EBE6DF]" />
                <div className="h-4 w-2/3 animate-pulse rounded bg-[#EBE6DF]" />
              </div>
            </div>
          ) : error ? (
            <div className="rounded-lg border border-[#9A3412]/30 bg-[#FEF2F2] p-6 text-[#7F1D1D]">
              <div className="flex items-start gap-3">
                <Info className="mt-0.5 h-5 w-5 shrink-0" />
                <div className="space-y-3">
                  <p className="text-sm font-medium leading-relaxed">{error}</p>
                  <button
                    type="button"
                    onClick={onRetry}
                    className="inline-flex min-h-[40px] items-center rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524]"
                  >
                    Retry Summary
                  </button>
                </div>
              </div>
            </div>
          ) : summary ? (
            <div className="max-w-2xl space-y-8">
              {summary.coverageNote && (
                <div className="flex items-start gap-2.5 rounded-lg border border-[#E5E0D5] bg-[#F3EFE6] px-4 py-3 text-xs leading-relaxed text-[#44403C]">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-[#78350F]" />
                  <span>{summary.coverageNote}</span>
                </div>
              )}

              <section aria-labelledby="executive-takeaway-heading">
                <h2
                  id="executive-takeaway-heading"
                  className="mb-3 text-xs font-semibold tracking-wider text-[#57534E] uppercase"
                >
                  Executive Takeaway
                </h2>
                <p className="editorial-drop-cap text-lg leading-[1.75] text-[#1C1917]">
                  {summary.executiveTakeaway}
                </p>
              </section>

              <section aria-labelledby="key-points-heading" className="border-t border-[#E5E0D5] pt-7">
                <h2
                  id="key-points-heading"
                  className="mb-5 font-serif text-xl font-semibold text-[#1C1917]"
                >
                  Key Developments
                </h2>
                <ol className="space-y-5">
                  {summary.keyPoints.map((point, index) => (
                    <li
                      key={`${index}-${point.slice(0, 16)}`}
                      className="flex items-baseline gap-4 border-b border-[#E5E0D5]/70 pb-4 last:border-b-0 last:pb-0"
                    >
                      <span className="font-mono text-xs font-medium text-[#9A3412] tabular-nums shrink-0">
                        {String(index + 1).padStart(2, '0')}.
                      </span>
                      <p className="text-[15.5px] leading-[1.65] text-[#292524]">{point}</p>
                    </li>
                  ))}
                </ol>
              </section>

              <section aria-labelledby="why-it-matters-heading" className="border-t border-[#E5E0D5] pt-7">
                <h2
                  id="why-it-matters-heading"
                  className="mb-3 font-serif text-xl font-semibold text-[#1C1917]"
                >
                  Why It Matters
                </h2>
                <p className="text-[15.5px] leading-[1.75] text-[#292524]">{summary.whyItMatters}</p>
              </section>

              <section aria-labelledby="ask-story-heading" className="border-t border-[#E5E0D5] pt-7">
                <h2
                  id="ask-story-heading"
                  className="mb-2 font-serif text-xl font-semibold text-[#1C1917]"
                >
                  Ask About This Story
                </h2>
                <p className="mb-4 text-sm text-[#57534E]">
                  Query specific details, timeline points, or figures from the dispatch.
                </p>

                {qaHistory.length > 0 && (
                  <div className="mb-5 space-y-4">
                    {qaHistory.map((item, idx) => (
                      <div
                        key={idx}
                        className="rounded-lg border border-[#E5E0D5] bg-[#F3EFE6]/60 p-4 space-y-2"
                      >
                        <p className="text-xs font-semibold text-[#1C1917]">{item.question}</p>
                        <p className="text-sm leading-relaxed text-[#292524]">{item.answer}</p>
                      </div>
                    ))}
                  </div>
                )}

                {qaError && (
                  <p className="mb-3 text-xs font-medium text-[#9A3412]">{qaError}</p>
                )}

                <form onSubmit={handleAskQuestion} className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="text"
                    value={question}
                    onChange={(e) => setQuestion(e.target.value)}
                    placeholder="e.g., What are the stated timelines or next steps?"
                    className="min-h-[44px] flex-1 rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3.5 py-2 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#1E3A8A] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={qaLoading || !question.trim()}
                    className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-md bg-[#1E3A8A] px-5 py-2 text-sm font-medium text-white transition-colors hover:bg-[#1E40AF] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap shrink-0"
                  >
                    {qaLoading ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <Send className="h-4 w-4" />
                    )}
                    Ask
                  </button>
                </form>
              </section>
            </div>
          ) : null}
        </div>

        {/* 30% Margin Notes Sidebar */}
        <aside className="lg:col-span-4">
          <div className="space-y-6 rounded-lg border border-[#E5E0D5] bg-[#F3EFE6]/70 p-6 lg:sticky lg:top-6">
            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                disabled={!summary || isLoading}
                onClick={onToggleSave}
                className={`inline-flex min-h-[40px] flex-1 items-center justify-center gap-2 rounded-md border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  isSaved
                    ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                    : 'border-[#D6CEBE] bg-[#FFFFFF] text-[#1C1917] hover:border-[#1C1917]'
                } disabled:opacity-50`}
              >
                <Bookmark className="h-3.5 w-3.5" />
                {isSaved ? 'Saved' : 'Save Brief'}
              </button>

              <button
                type="button"
                disabled={!summary || isLoading}
                onClick={handleCopyBrief}
                className="inline-flex min-h-[40px] items-center justify-center gap-2 rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#1C1917] disabled:opacity-50 whitespace-nowrap shrink-0"
              >
                {copied ? <Check className="h-3.5 w-3.5 text-[#14532D]" /> : <Copy className="h-3.5 w-3.5" />}
                {copied ? 'Copied' : 'Copy'}
              </button>
            </div>

            {summary && (
              <>
                <div className="border-t border-[#E5E0D5] pt-5">
                  <h3 className="mb-3 text-xs font-semibold tracking-wider text-[#57534E] uppercase">
                    Brief Metrics
                  </h3>
                  <dl className="grid grid-cols-3 gap-3 text-left">
                    <div>
                      <dt className="text-[11px] text-[#57534E]">Source</dt>
                      <dd className="mt-0.5 font-mono text-sm font-medium text-[#1C1917] tabular-nums">
                        ~{summary.originalWordCount}w
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#57534E]">Brief</dt>
                      <dd className="mt-0.5 font-mono text-sm font-medium text-[#1C1917] tabular-nums">
                        {summary.summaryWordCount}w
                      </dd>
                    </div>
                    <div>
                      <dt className="text-[11px] text-[#57534E]">Time Saved</dt>
                      <dd className="mt-0.5 font-mono text-sm font-medium text-[#14532D] tabular-nums">
                        {summary.readTimeSavedMinutes} min
                      </dd>
                    </div>
                  </dl>
                </div>

                {summary.notableFigures.length > 0 && (
                  <div className="border-t border-[#E5E0D5] pt-5">
                    <h3 className="mb-3 text-xs font-semibold tracking-wider text-[#57534E] uppercase">
                      Notable Figures &amp; Citations
                    </h3>
                    <dl className="space-y-3">
                      {summary.notableFigures.map((fig, index) => (
                        <div key={index} className="border-b border-[#E5E0D5]/70 pb-2.5 last:border-b-0 last:pb-0">
                          <dt className="font-mono text-xs font-medium text-[#1C1917] tabular-nums">
                            {fig.label}
                          </dt>
                          <dd className="mt-0.5 text-xs leading-relaxed text-[#44403C]">
                            {fig.detail}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}

                {summary.sources && summary.sources.length > 0 && (
                  <div className="border-t border-[#E5E0D5] pt-5">
                    <h3 className="mb-2.5 text-xs font-semibold tracking-wider text-[#57534E] uppercase">
                      Grounded Sources
                    </h3>
                    <ul className="space-y-2">
                      {summary.sources.map((src, idx) => (
                        <li key={idx}>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A8A] underline-offset-2 hover:underline"
                          >
                            <span className="truncate max-w-[230px]">{src.title}</span>
                            <ArrowUpRight className="h-3 w-3 shrink-0" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {summary.sources && summary.sources.length > 0 && (
                  <div className="border-t border-[#E5E0D5] pt-5">
                    <h3 className="mb-2.5 text-xs font-semibold tracking-wider text-[#57534E] uppercase">
                      Grounded Sources
                    </h3>
                    <ul className="space-y-2">
                      {summary.sources.map((src, idx) => (
                        <li key={idx}>
                          <a
                            href={src.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1E3A8A] underline-offset-2 hover:underline"
                          >
                            <span className="truncate max-w-[230px]">{src.title}</span>
                            <ArrowUpRight className="h-3 w-3 shrink-0" />
                          </a>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {summary.topics.length > 0 && (
                  <div className="border-t border-[#E5E0D5] pt-5">
                    <h3 className="mb-1.5 text-xs font-semibold tracking-wider text-[#57534E] uppercase">
                      Index Topics
                    </h3>
                    <p className="text-xs leading-relaxed text-[#44403C]">
                      {summary.topics.join(' · ')}
                    </p>
                  </div>
                )}
              </>
            )}

            {article.url && (
              <div className="border-t border-[#E5E0D5] pt-5">
                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[40px] w-full items-center justify-between rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#1C1917]"
                >
                  <span>Read Full Original Dispatch</span>
                  <ArrowUpRight className="h-4 w-4 text-[#57534E]" />
                </a>
              </div>
            )}
          </div>
        </aside>
      </div>
    </article>
  );
}
