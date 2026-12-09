import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowUpRight,
  Bookmark,
  BookOpen,
  Info,
  Loader2,
  RefreshCw,
  Search,
} from 'lucide-react';
import { ArticleImage } from './components/ArticleImage';
import { BriefReader } from './components/BriefReader';
import { UrlSummarizerModal } from './components/UrlSummarizerModal';
import {
  ArticleSummary,
  NewsArticle,
  NewsCategory,
  NewsRegion,
  SavedBrief,
  SummaryDepth,
} from './types/news';
import { formatDateline, formatRelativeTime } from './utils/editorialImages';
import { safeReadJson } from './utils/safeFetchJson';

type NavSection = 'Front Page' | 'Trending' | 'World' | 'Tech & Science' | 'Saved';

interface NewsApiResponse {
  region: NewsRegion;
  articles: NewsArticle[];
  fetchedAt: string;
  cached: boolean;
  digestRunning: boolean;
  digestCompleted: number;
  digestTotal: number;
  digestError?: string;
  error?: string;
}

const REGION_OPTIONS: Array<{ value: NewsRegion; label: string }> = [
  { value: 'GLOBAL', label: 'Global' },
  { value: 'US', label: 'United States' },
  { value: 'GB', label: 'United Kingdom' },
  { value: 'IN', label: 'India' },
  { value: 'JP', label: 'Japan' },
  { value: 'DE', label: 'Germany' },
];

const NAV_ITEMS: NavSection[] = ['Front Page', 'Trending', 'World', 'Tech & Science', 'Saved'];
const SAVED_STORAGE_KEY = 'thedispatch_saved_briefs_v1';

function loadSavedBriefs(): SavedBrief[] {
  try {
    const raw = localStorage.getItem(SAVED_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [region, setRegion] = useState<NewsRegion>('GLOBAL');
  const [activeNav, setActiveNav] = useState<NavSection>('Front Page');
  const [categoryFilter, setCategoryFilter] = useState<NewsCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');

  const [articles, setArticles] = useState<NewsArticle[]>([]);
  const [fetchedAt, setFetchedAt] = useState<string | null>(null);
  const [loadingFeed, setLoadingFeed] = useState<boolean>(true);
  const [feedError, setFeedError] = useState<string | null>(null);

  const [digestRunning, setDigestRunning] = useState<boolean>(false);
  const [digestCompleted, setDigestCompleted] = useState<number>(0);
  const [digestTotal, setDigestTotal] = useState<number>(0);
  const [digestError, setDigestError] = useState<string | null>(null);

  const [autoRefreshEnabled, setAutoRefreshEnabled] = useState<boolean>(true);

  const [selectedArticle, setSelectedArticle] = useState<NewsArticle | null>(null);
  const [selectedDepth, setSelectedDepth] = useState<SummaryDepth>('standard');
  const [summaryCache, setSummaryCache] = useState<Record<string, ArticleSummary>>({});
  const [loadingSummary, setLoadingSummary] = useState<boolean>(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);

  const [savedBriefs, setSavedBriefs] = useState<SavedBrief[]>(() => loadSavedBriefs());
  const [isUrlModalOpen, setIsUrlModalOpen] = useState<boolean>(false);

  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(SAVED_STORAGE_KEY, JSON.stringify(savedBriefs));
    } catch {
      // Ignore storage quota errors
    }
  }, [savedBriefs]);

  const fetchNews = useCallback(
    async (targetRegion: NewsRegion, options?: { refresh?: boolean; silent?: boolean }) => {
      if (!options?.silent) {
        setLoadingFeed(true);
      }
      setFeedError(null);

      try {
        const params = new URLSearchParams({ region: targetRegion });
        if (options?.refresh) params.set('refresh', '1');

        const res = await fetch(`/api/news?${params.toString()}`);
        const data = await safeReadJson<NewsApiResponse>(res);
        if (!res.ok) {
          throw new Error(data.error || 'Unable to load global trending news.');
        }

        setArticles(data.articles);
        setFetchedAt(data.fetchedAt);
        setDigestRunning(Boolean(data.digestRunning));
        setDigestCompleted(data.digestCompleted ?? 0);
        setDigestTotal(data.digestTotal ?? 0);
        setDigestError(data.digestError || null);

        // Sync any completed automated summaries into local summaryCache
        setSummaryCache((prev) => {
          const next = { ...prev };
          let changed = false;
          for (const art of data.articles) {
            if (art.autoSummary) {
              const key = `${art.id}:${art.autoSummary.depth}`;
              if (!next[key]) {
                next[key] = art.autoSummary;
                changed = true;
              }
            }
          }
          return changed ? next : prev;
        });
      } catch (err) {
        if (!options?.silent) {
          setFeedError(err instanceof Error ? err.message : 'Unable to reach live news feeds.');
        }
      } finally {
        if (!options?.silent) {
          setLoadingFeed(false);
        }
      }
    },
    []
  );

  // Initial load & region switch
  useEffect(() => {
    void fetchNews(region);
  }, [region, fetchNews]);

  // Poll while server background automated digest is finishing summaries
  useEffect(() => {
    if (pollTimerRef.current) {
      window.clearTimeout(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    if (digestRunning) {
      pollTimerRef.current = window.setTimeout(() => {
        void fetchNews(region, { silent: true });
      }, 2400);
    }
    return () => {
      if (pollTimerRef.current) {
        window.clearTimeout(pollTimerRef.current);
      }
    };
  }, [digestRunning, digestCompleted, region, fetchNews]);

  // Periodic 5-minute automated live refresh when enabled
  useEffect(() => {
    if (!autoRefreshEnabled) return;
    const intervalId = window.setInterval(() => {
      void fetchNews(region, { refresh: true, silent: true });
    }, 5 * 60 * 1000);
    return () => window.clearInterval(intervalId);
  }, [autoRefreshEnabled, region, fetchNews]);

  const handleRetryDigest = async () => {
    setDigestError(null);
    setDigestRunning(true);
    try {
      await fetch('/api/digest/retry', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ region }),
      });
      await fetchNews(region, { silent: true });
    } catch {
      setDigestRunning(false);
    }
  };

  const requestSummary = useCallback(
    async (
      article: NewsArticle,
      depth: SummaryDepth,
      overrides?: { url?: string; text?: string; force?: boolean }
    ) => {
      const cacheKey = `${article.id}:${depth}`;
      if (!overrides?.force && summaryCache[cacheKey]) {
        setSummaryError(null);
        setLoadingSummary(false);
        return;
      }

      if (!overrides?.force && depth === 'standard' && article.autoSummary) {
        setSummaryCache((prev) => ({ ...prev, [cacheKey]: article.autoSummary! }));
        setSummaryError(null);
        setLoadingSummary(false);
        return;
      }

      setLoadingSummary(true);
      setSummaryError(null);

      try {
        const res = await fetch('/api/summarize', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            articleId: article.id,
            url: overrides?.url ?? (article.url || undefined),
            text: overrides?.text ?? (article.snippet || undefined),
            title: article.title,
            source: article.source,
            depth,
            force: overrides?.force,
          }),
        });
        const data = await safeReadJson<{ summary?: ArticleSummary; error?: string }>(res);
        if (!res.ok || !data.summary) {
          throw new Error(data.error || 'Could not generate editorial brief.');
        }

        setSummaryCache((prev) => ({
          ...prev,
          [cacheKey]: data.summary!,
        }));
      } catch (err) {
        setSummaryError(err instanceof Error ? err.message : 'Unable to summarize this story.');
      } finally {
        setLoadingSummary(false);
      }
    },
    [summaryCache]
  );

  const handleOpenArticle = (article: NewsArticle) => {
    setSelectedArticle(article);
    setSelectedDepth('standard');
    void requestSummary(article, 'standard');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleChangeDepth = (newDepth: SummaryDepth) => {
    if (!selectedArticle) return;
    setSelectedDepth(newDepth);
    void requestSummary(selectedArticle, newDepth);
  };

  const handleCustomSubmit = (payload: {
    url?: string;
    text?: string;
    title?: string;
    depth: SummaryDepth;
  }) => {
    const customId = `custom_${Date.now().toString(36)}`;
    const customArticle: NewsArticle = {
      id: customId,
      title: payload.title || (payload.url ? 'Custom Dispatch Brief' : 'Pasted Article Brief'),
      snippet: payload.text ? payload.text.slice(0, 220) : '',
      url: payload.url || '',
      source: payload.url ? new URL(payload.url).hostname.replace(/^www\./, '') : 'Reader Submission',
      category: 'World',
      publishedAt: new Date().toISOString(),
      estimatedReadMinutes: 4,
    };

    setSelectedArticle(customArticle);
    setSelectedDepth(payload.depth);
    void requestSummary(customArticle, payload.depth, {
      url: payload.url,
      text: payload.text,
      force: true,
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const activeSummary = selectedArticle
    ? summaryCache[`${selectedArticle.id}:${selectedDepth}`] ??
      (selectedDepth === 'standard' ? selectedArticle.autoSummary ?? null : null)
    : null;

  const isSelectedSaved = selectedArticle
    ? savedBriefs.some((item) => item.article.id === selectedArticle.id)
    : false;

  const handleToggleSave = (article: NewsArticle, summary?: ArticleSummary | null) => {
    const resolvedSummary = summary ?? summaryCache[`${article.id}:standard`] ?? article.autoSummary;
    if (!resolvedSummary) return;

    setSavedBriefs((prev) => {
      const exists = prev.some((item) => item.article.id === article.id);
      if (exists) {
        return prev.filter((item) => item.article.id !== article.id);
      }
      return [
        {
          id: `${article.id}_${Date.now()}`,
          article,
          summary: resolvedSummary,
          savedAt: new Date().toISOString(),
        },
        ...prev,
      ];
    });
  };

  const handleNavClick = (section: NavSection) => {
    setSelectedArticle(null);
    setActiveNav(section);
    if (section === 'Front Page' || section === 'Trending') {
      setCategoryFilter('All');
    } else if (section === 'World') {
      setCategoryFilter('World');
    } else if (section === 'Tech & Science') {
      setCategoryFilter('Technology');
    }
  };

  const filteredArticles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return articles.filter((art) => {
      if (activeNav === 'Trending' && !art.isTrending) return false;
      if (activeNav === 'Tech & Science' && art.category !== 'Technology' && art.category !== 'Science') {
        return false;
      }
      if (activeNav !== 'Tech & Science' && categoryFilter !== 'All' && art.category !== categoryFilter) {
        return false;
      }
      if (!q) return true;
      return (
        art.title.toLowerCase().includes(q) ||
        art.snippet.toLowerCase().includes(q) ||
        art.source.toLowerCase().includes(q) ||
        (art.autoSummary?.executiveTakeaway.toLowerCase().includes(q) ?? false)
      );
    });
  }, [articles, activeNav, categoryFilter, searchQuery]);

  const leadArticle = filteredArticles[0] ?? null;
  const secondaryArticles = filteredArticles.slice(1, 4);
  const wireArticles = filteredArticles.slice(4);

  const getArticleSummary = (art: NewsArticle): ArticleSummary | undefined =>
    summaryCache[`${art.id}:standard`] ?? art.autoSummary;

  return (
    <div className="min-h-screen bg-[#FBF9F5] text-[#1C1917]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="border-b border-[#E5E0D5] bg-[#FBF9F5]">
        <div className="mx-auto flex max-w-[1200px] items-center justify-between gap-8 px-4 py-4 sm:px-6 lg:px-8">
          <button
            type="button"
            onClick={() => handleNavClick('Front Page')}
            className="font-serif text-xl font-bold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
          >
            The Dispatch
          </button>

          <nav className="hidden md:flex items-center gap-6" aria-label="Primary navigation">
            {NAV_ITEMS.map((item) => {
              const isActive = !selectedArticle && activeNav === item;
              return (
                <button
                  key={item}
                  type="button"
                  onClick={() => handleNavClick(item)}
                  className={`text-sm font-medium transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                    isActive
                      ? 'text-[#1C1917] underline decoration-[#9A3412] decoration-2 underline-offset-8'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {item === 'Saved' && savedBriefs.length > 0 ? `Saved (${savedBriefs.length})` : item}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => setIsUrlModalOpen(true)}
              className="rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524] whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A]"
            >
              Summarize URL
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      {selectedArticle ? (
        <main>
          <BriefReader
            article={selectedArticle}
            summary={activeSummary}
            isLoading={loadingSummary}
            error={summaryError}
            depth={selectedDepth}
            isSaved={isSelectedSaved}
            onChangeDepth={handleChangeDepth}
            onToggleSave={() => handleToggleSave(selectedArticle, activeSummary)}
            onRetry={() => void requestSummary(selectedArticle, selectedDepth, { force: true })}
            onBack={() => setSelectedArticle(null)}
          />
        </main>
      ) : activeNav === 'Saved' ? (
        <main className="mx-auto max-w-[1200px] px-4 py-10 sm:px-6 lg:px-8">
          <div className="border-b border-[#E5E0D5] pb-6">
            <p className="text-xs font-medium tracking-widest text-[#57534E] uppercase">
              Personal Reading Archive
            </p>
            <h1 className="mt-2 font-serif text-3xl font-semibold text-[#1C1917] sm:text-4xl [text-wrap:balance]">
              Saved Editorial Briefs
            </h1>
          </div>

          {savedBriefs.length === 0 ? (
            <div className="py-16 text-center">
              <BookOpen className="mx-auto h-10 w-10 text-[#78716C] stroke-[1.25]" />
              <h2 className="mt-4 font-serif text-xl font-medium text-[#1C1917]">
                No saved briefs yet
              </h2>
              <p className="mx-auto mt-2 max-w-md text-sm text-[#57534E]">
                Open any trending story on the front page and click Save Brief to keep its summary here for offline reading.
              </p>
              <button
                type="button"
                onClick={() => handleNavClick('Front Page')}
                className="mt-6 min-h-[40px] rounded-md bg-[#1C1917] px-5 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524]"
              >
                Return to Front Page
              </button>
            </div>
          ) : (
            <div className="divide-y divide-[#E5E0D5]">
              {savedBriefs.map((item) => (
                <div
                  key={item.id}
                  className="flex flex-col justify-between gap-6 py-7 md:flex-row md:items-start"
                >
                  <div className="max-w-2xl space-y-2.5">
                    <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                      <span className="font-semibold text-[#9A3412]">{item.article.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{item.article.source}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">
                        Saved {formatRelativeTime(item.savedAt)}
                      </span>
                    </div>
                    <h2 className="font-serif text-2xl font-semibold leading-snug text-[#1C1917]">
                      {item.summary.headline}
                    </h2>
                    <p className="text-sm leading-relaxed text-[#44403C]">
                      {item.summary.executiveTakeaway}
                    </p>
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setSummaryCache((prev) => ({
                          ...prev,
                          [`${item.article.id}:${item.summary.depth}`]: item.summary,
                        }));
                        setSelectedArticle(item.article);
                        setSelectedDepth(item.summary.depth);
                      }}
                      className="min-h-[40px] rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524] whitespace-nowrap shrink-0"
                    >
                      Open Brief
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setSavedBriefs((prev) => prev.filter((s) => s.id !== item.id))
                      }
                      className="min-h-[40px] rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#44403C] transition-colors hover:border-[#1C1917] whitespace-nowrap shrink-0"
                    >
                      Remove
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </main>
      ) : (
        <main className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6 lg:px-8">
          {/* Broadsheet Masthead & Live Controls */}
          <section className="border-b-2 border-[#1C1917] pb-6">
            <div className="flex flex-wrap items-center justify-between gap-4 text-xs text-[#57534E]">
              <span>{formatDateline()}</span>
              <div className="flex flex-wrap items-center gap-4">
                {fetchedAt && (
                  <span className="font-mono tabular-nums">
                    Updated {formatRelativeTime(fetchedAt)}
                  </span>
                )}
                <button
                  type="button"
                  onClick={() => setAutoRefreshEnabled((v) => !v)}
                  className="font-medium text-[#44403C] underline-offset-4 hover:text-[#1C1917] hover:underline whitespace-nowrap shrink-0"
                >
                  Auto-Refresh: {autoRefreshEnabled ? 'On' : 'Paused'}
                </button>
              </div>
            </div>

            <div className="mt-5 flex flex-col justify-between gap-6 lg:flex-row lg:items-end">
              <div>
                <h1 className="font-serif text-4xl font-semibold tracking-tight text-[#1C1917] sm:text-5xl [text-wrap:balance]">
                  Global Trending Dispatches
                </h1>
                <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#57534E]">
                  Live worldwide trending topics paired with automated Gemini search-grounded summaries.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-3">
                <label htmlFor="region-select" className="sr-only">
                  Edition region
                </label>
                <select
                  id="region-select"
                  value={region}
                  onChange={(e) => setRegion(e.target.value as NewsRegion)}
                  className="min-h-[40px] rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3 py-2 text-xs font-medium text-[#1C1917] focus:border-[#1E3A8A] focus:outline-none"
                >
                  {REGION_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      Edition: {opt.label}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  disabled={loadingFeed}
                  onClick={() => void fetchNews(region, { refresh: true })}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#1C1917] disabled:opacity-50 whitespace-nowrap shrink-0"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${loadingFeed ? 'animate-spin' : ''}`} />
                  Refresh Wire
                </button>
              </div>
            </div>

            {/* Category Filter & Search Toolbar */}
            <div className="mt-6 flex flex-col justify-between gap-4 border-t border-[#E5E0D5] pt-4 sm:flex-row sm:items-center">
              <div
                className="flex items-center gap-1 overflow-x-auto rounded-lg border border-[#E5E0D5] bg-[#F3EFE6] p-1"
                role="tablist"
                aria-label="Filter by desk"
              >
                {(['All', 'World', 'Technology', 'Science', 'Markets'] as NewsCategory[]).map(
                  (cat) => {
                    const active = categoryFilter === cat;
                    return (
                      <button
                        key={cat}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => {
                          setActiveNav('Front Page');
                          setCategoryFilter(cat);
                        }}
                        className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                          active
                            ? 'bg-[#FFFFFF] text-[#1C1917] shadow-xs'
                            : 'text-[#57534E] hover:text-[#1C1917]'
                        }`}
                      >
                        {cat}
                      </button>
                    );
                  }
                )}
              </div>

              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#78716C]" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Filter trending topics..."
                  aria-label="Filter trending topics"
                  className="min-h-[40px] w-full rounded-md border border-[#D6CEBE] bg-[#FFFFFF] pr-3 pl-9 text-xs text-[#1C1917] placeholder:text-[#78716C] focus:border-[#1E3A8A] focus:outline-none"
                />
              </div>
            </div>
          </section>

          {/* Automated Digest Progress / Error Notice */}
          {(digestRunning || digestError) && (
            <div className="mt-6 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#E5E0D5] bg-[#F3EFE6]/70 px-4 py-3 text-xs text-[#44403C]">
              {digestRunning ? (
                <div className="flex items-center gap-2.5">
                  <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A]" />
                  <span>
                    Generating automated AI summaries for top trending stories (
                    <span className="font-mono tabular-nums">
                      {digestCompleted}/{digestTotal}
                    </span>
                    )...
                  </span>
                </div>
              ) : digestError ? (
                <>
                  <div className="flex items-center gap-2.5 text-[#9A3412]">
                    <Info className="h-4 w-4 shrink-0" />
                    <span>{digestError}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRetryDigest()}
                    className="rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-3 py-1.5 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#1C1917] whitespace-nowrap shrink-0"
                  >
                    Retry Summaries
                  </button>
                </>
              ) : null}
            </div>
          )}

          {/* Loading / Error / Content */}
          {loadingFeed && articles.length === 0 ? (
            <div className="py-16 space-y-8" aria-live="polite">
              <div className="grid grid-cols-1 gap-8 lg:grid-cols-12">
                <div className="space-y-4 lg:col-span-6">
                  <div className="h-4 w-40 animate-pulse rounded bg-[#EBE6DF]" />
                  <div className="h-10 w-full animate-pulse rounded bg-[#EBE6DF]" />
                  <div className="h-10 w-4/5 animate-pulse rounded bg-[#EBE6DF]" />
                  <div className="h-24 w-full animate-pulse rounded bg-[#EBE6DF]" />
                </div>
                <div className="h-72 animate-pulse rounded-lg bg-[#EBE6DF] lg:col-span-6" />
              </div>
            </div>
          ) : feedError && articles.length === 0 ? (
            <div className="my-10 rounded-lg border border-[#9A3412]/30 bg-[#FEF2F2] p-6 text-[#7F1D1D]">
              <p className="text-sm font-medium">{feedError}</p>
              <button
                type="button"
                onClick={() => void fetchNews(region, { refresh: true })}
                className="mt-4 min-h-[40px] rounded-md bg-[#1C1917] px-4 py-2 text-xs font-medium text-[#FBF9F5]"
              >
                Retry Live Wire
              </button>
            </div>
          ) : filteredArticles.length === 0 ? (
            <div className="py-16 text-center">
              <p className="font-serif text-xl text-[#1C1917]">No stories match your filter.</p>
              <button
                type="button"
                onClick={() => {
                  setCategoryFilter('All');
                  setSearchQuery('');
                  setActiveNav('Front Page');
                }}
                className="mt-4 min-h-[40px] rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#1C1917]"
              >
                Clear Filters
              </button>
            </div>
          ) : (
            <>
              {/* Tier 1: Lead Story with Direct Automated AI Summary */}
              {leadArticle && (() => {
                const leadSummary = getArticleSummary(leadArticle);
                const leadSaved = savedBriefs.some((s) => s.article.id === leadArticle.id);
                return (
                  <section className="border-b border-[#E5E0D5] py-10" aria-label="Lead story">
                    <div className="grid grid-cols-1 items-stretch gap-8 lg:grid-cols-12">
                      <div className="flex flex-col justify-between lg:col-span-6">
                        <div>
                          <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                            <span className="font-semibold text-[#9A3412]">
                              {leadArticle.isTrending ? 'Lead Trending' : leadArticle.category}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{leadArticle.source}</span>
                            {leadArticle.trendTraffic && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="font-mono tabular-nums">
                                  {leadArticle.trendTraffic} searches
                                </span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span className="font-mono tabular-nums">
                              {formatRelativeTime(leadArticle.publishedAt)}
                            </span>
                          </div>

                          <h2 className="font-serif text-3xl font-semibold leading-tight tracking-tight text-[#1C1917] sm:text-4xl [text-wrap:balance]">
                            <button
                              type="button"
                              onClick={() => handleOpenArticle(leadArticle)}
                              className="text-left transition-colors hover:text-[#1E3A8A]"
                            >
                              {leadSummary?.headline || leadArticle.title}
                            </button>
                          </h2>

                          {leadSummary ? (
                            <div className="mt-5 space-y-4">
                              <p className="editorial-drop-cap text-base leading-[1.7] text-[#292524]">
                                {leadSummary.executiveTakeaway}
                              </p>
                              {leadSummary.keyPoints.length > 0 && (
                                <ul className="space-y-2 border-t border-[#E5E0D5] pt-4">
                                  {leadSummary.keyPoints.slice(0, 3).map((pt, idx) => (
                                    <li
                                      key={idx}
                                      className="flex items-baseline gap-3 text-sm leading-relaxed text-[#44403C]"
                                    >
                                      <span className="font-mono text-xs text-[#9A3412] tabular-nums shrink-0">
                                        {String(idx + 1).padStart(2, '0')}.
                                      </span>
                                      <span>{pt}</span>
                                    </li>
                                  ))}
                                </ul>
                              )}
                            </div>
                          ) : (
                            <div className="mt-5 space-y-3">
                              <p className="text-base leading-relaxed text-[#44403C]">
                                {leadArticle.snippet}
                              </p>
                              {digestRunning && (
                                <p className="text-xs font-medium text-[#1E3A8A]">
                                  Preparing automated AI brief...
                                </p>
                              )}
                            </div>
                          )}
                        </div>

                        <div className="mt-6 flex flex-wrap items-center gap-3 pt-4">
                          <button
                            type="button"
                            onClick={() => handleOpenArticle(leadArticle)}
                            className="min-h-[40px] rounded-md bg-[#1C1917] px-5 py-2 text-xs font-medium text-[#FBF9F5] transition-colors hover:bg-[#292524] whitespace-nowrap shrink-0"
                          >
                            {leadSummary ? 'Open Full Brief & Q&A' : 'Generate Brief'}
                          </button>

                          {leadSummary && (
                            <button
                              type="button"
                              onClick={() => handleToggleSave(leadArticle, leadSummary)}
                              className={`inline-flex min-h-[40px] items-center gap-2 rounded-md border px-4 py-2 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                leadSaved
                                  ? 'border-[#1E3A8A] bg-[#1E3A8A] text-white'
                                  : 'border-[#D6CEBE] bg-[#FFFFFF] text-[#1C1917] hover:border-[#1C1917]'
                              }`}
                            >
                              <Bookmark className="h-3.5 w-3.5" />
                              {leadSaved ? 'Saved' : 'Save'}
                            </button>
                          )}

                          <a
                            href={leadArticle.url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex min-h-[40px] items-center gap-1.5 px-2 text-xs font-medium text-[#57534E] transition-colors hover:text-[#1C1917] whitespace-nowrap shrink-0"
                          >
                            Source
                            <ArrowUpRight className="h-3.5 w-3.5" />
                          </a>
                        </div>
                      </div>

                      <div className="overflow-hidden rounded-lg border border-[#E5E0D5] lg:col-span-6">
                        <ArticleImage
                          key={`${leadArticle.id}-${leadArticle.imageUrl ?? leadArticle.category}`}
                          src={leadArticle.imageUrl}
                          category={leadArticle.category}
                          alt={leadArticle.title}
                          className="h-64 w-full lg:h-full"
                        />
                      </div>
                    </div>
                  </section>
                );
              })()}

              {/* Tier 2: Secondary Trending Features with Direct AI Summaries */}
              {secondaryArticles.length > 0 && (
                <section className="border-b border-[#E5E0D5] py-10" aria-label="Trending briefs">
                  <div className="mb-6 flex items-baseline justify-between gap-4">
                    <h2 className="font-serif text-2xl font-semibold text-[#1C1917]">
                      Top Trending Briefs
                    </h2>
                    <span className="text-xs text-[#57534E]">
                      Automated AI takeaways updated live
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-8 md:grid-cols-3">
                    {secondaryArticles.map((art) => {
                      const autoSum = getArticleSummary(art);
                      const isSaved = savedBriefs.some((s) => s.article.id === art.id);
                      return (
                        <article
                          key={art.id}
                          className="flex flex-col justify-between border-b border-[#E5E0D5] pb-6 md:border-b-0 md:pb-0"
                        >
                          <div>
                            <div className="overflow-hidden rounded-lg border border-[#E5E0D5]">
                              <ArticleImage
                                key={`${art.id}-${art.imageUrl ?? art.category}`}
                                src={art.imageUrl}
                                category={art.category}
                                alt={art.title}
                                className="aspect-4/3 w-full"
                              />
                            </div>

                            <div className="mt-4 flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                              <span className="font-semibold text-[#9A3412]">{art.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{art.source}</span>
                              {art.trendTraffic && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {art.trendTraffic}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatRelativeTime(art.publishedAt)}
                              </span>
                            </div>

                            <h3 className="mt-2 font-serif text-xl font-semibold leading-snug text-[#1C1917]">
                              <button
                                type="button"
                                onClick={() => handleOpenArticle(art)}
                                className="text-left transition-colors hover:text-[#1E3A8A]"
                              >
                                {autoSum?.headline || art.title}
                              </button>
                            </h3>

                            <p className="mt-2.5 text-sm leading-relaxed text-[#44403C]">
                              {autoSum ? autoSum.executiveTakeaway : art.snippet}
                            </p>

                            {autoSum && autoSum.keyPoints.length > 0 && (
                              <ul className="mt-3 space-y-1.5 border-t border-[#E5E0D5]/80 pt-3">
                                {autoSum.keyPoints.slice(0, 2).map((pt, i) => (
                                  <li key={i} className="text-xs leading-relaxed text-[#57534E]">
                                    • {pt}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </div>

                          <div className="mt-5 flex items-center justify-between gap-3 pt-2">
                            <button
                              type="button"
                              onClick={() => handleOpenArticle(art)}
                              className="text-xs font-semibold text-[#1E3A8A] underline-offset-4 hover:underline whitespace-nowrap shrink-0"
                            >
                              {autoSum ? 'Read Full Brief' : 'Summarize Story'}
                            </button>

                            {autoSum && (
                              <button
                                type="button"
                                onClick={() => handleToggleSave(art, autoSum)}
                                aria-label={isSaved ? 'Remove saved brief' : 'Save brief'}
                                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-[#57534E] transition-colors hover:bg-[#EFEAE0] hover:text-[#1C1917]"
                              >
                                <Bookmark
                                  className={`h-4 w-4 ${isSaved ? 'fill-[#1E3A8A] text-[#1E3A8A]' : ''}`}
                                />
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}

              {/* Tier 3: Global Wire & Remaining Trending Topics */}
              {wireArticles.length > 0 && (
                <section className="py-10" aria-label="Global wire">
                  <div className="mb-4 flex items-baseline justify-between gap-4">
                    <h2 className="font-serif text-2xl font-semibold text-[#1C1917]">
                      Live Global Wire
                    </h2>
                    <span className="font-mono text-xs text-[#57534E] tabular-nums">
                      {wireArticles.length} dispatches
                    </span>
                  </div>

                  <div className="divide-y divide-[#E5E0D5]">
                    {wireArticles.map((art) => {
                      const autoSum = getArticleSummary(art);
                      return (
                        <article
                          key={art.id}
                          className="flex flex-col justify-between gap-4 py-5 md:flex-row md:items-center"
                        >
                          <div className="max-w-3xl space-y-1.5">
                            <div className="flex flex-wrap items-center gap-2 text-xs text-[#57534E]">
                              <span className="font-semibold text-[#9A3412]">{art.category}</span>
                              <span aria-hidden="true">·</span>
                              <span>{art.source}</span>
                              {art.trendTraffic && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    {art.trendTraffic}
                                  </span>
                                </>
                              )}
                              <span aria-hidden="true">·</span>
                              <span className="font-mono tabular-nums">
                                {formatRelativeTime(art.publishedAt)}
                              </span>
                            </div>

                            <h3 className="font-serif text-lg font-semibold leading-snug text-[#1C1917]">
                              <button
                                type="button"
                                onClick={() => handleOpenArticle(art)}
                                className="text-left transition-colors hover:text-[#1E3A8A]"
                              >
                                {autoSum?.headline || art.title}
                              </button>
                            </h3>

                            <p className="text-sm leading-relaxed text-[#57534E]">
                              {autoSum ? autoSum.executiveTakeaway : art.snippet}
                            </p>
                          </div>

                          <div className="flex items-center gap-3 shrink-0">
                            <button
                              type="button"
                              onClick={() => handleOpenArticle(art)}
                              className="min-h-[40px] rounded-md border border-[#D6CEBE] bg-[#FFFFFF] px-4 py-2 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#1C1917] whitespace-nowrap shrink-0"
                            >
                              {autoSum ? 'Read Brief' : 'Generate Brief'}
                            </button>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              )}
            </>
          )}
        </main>
      )}

      <footer className="mt-12 border-t border-[#E5E0D5] bg-[#F3EFE6]/50">
        <div className="mx-auto flex max-w-[1200px] flex-wrap items-center justify-between gap-4 px-4 py-6 text-xs text-[#57534E] sm:px-6 lg:px-8">
          <span>The Dispatch — Global Trending News &amp; AI Briefings</span>
          <span>Live RSS &amp; Google Trends Wire · Grounded Summaries</span>
        </div>
      </footer>

      <UrlSummarizerModal
        isOpen={isUrlModalOpen}
        onClose={() => setIsUrlModalOpen(false)}
        onSubmit={handleCustomSubmit}
      />
    </div>
  );
}
