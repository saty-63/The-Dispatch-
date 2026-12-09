import { XMLParser } from 'fast-xml-parser';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';

export type NewsCategory = 'World' | 'Technology' | 'Science' | 'Markets';
export type NewsRegion = 'GLOBAL' | 'US' | 'GB' | 'IN' | 'JP' | 'DE';
export type SummaryDepth = 'brief' | 'standard' | 'deep';

export interface GroundingSource {
  title: string;
  url: string;
}

export interface NotableFigure {
  label: string;
  detail: string;
}

export interface ArticleSummary {
  headline: string;
  executiveTakeaway: string;
  keyPoints: string[];
  whyItMatters: string;
  notableFigures: NotableFigure[];
  topics: string[];
  originalWordCount: number;
  summaryWordCount: number;
  readTimeSavedMinutes: number;
  coverageNote?: string;
  depth: SummaryDepth;
  generatedAt: string;
  articleContext?: string;
  modelUsed?: string;
  sources?: GroundingSource[];
}

export interface ServerArticle {
  id: string;
  title: string;
  snippet: string;
  url: string;
  source: string;
  category: NewsCategory;
  publishedAt: string;
  imageUrl?: string;
  estimatedReadMinutes: number;
  isTrending?: boolean;
  trendTraffic?: string;
  region?: NewsRegion;
  autoSummary?: ArticleSummary;
  extraContext?: string;
  relatedSources?: GroundingSource[];
}

interface FeedSource {
  url: string;
  source: string;
  category: NewsCategory;
}

export const VALID_REGIONS: NewsRegion[] = ['GLOBAL', 'US', 'GB', 'IN', 'JP', 'DE'];
export const AUTO_DIGEST_LIMIT = 6;

const FEED_SOURCES: FeedSource[] = [
  { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', source: 'BBC World', category: 'World' },
  { url: 'https://feeds.npr.org/1004/rss.xml', source: 'NPR World', category: 'World' },
  { url: 'https://feeds.arstechnica.com/arstechnica/index', source: 'Ars Technica', category: 'Technology' },
  { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', source: 'BBC Technology', category: 'Technology' },
  { url: 'https://feeds.bbci.co.uk/news/science_and_environment/rss.xml', source: 'BBC Science', category: 'Science' },
  { url: 'https://feeds.npr.org/1007/rss.xml', source: 'NPR Science', category: 'Science' },
  { url: 'https://feeds.bbci.co.uk/news/business/rss.xml', source: 'BBC Business', category: 'Markets' },
  { url: 'https://feeds.npr.org/1006/rss.xml', source: 'NPR Business', category: 'Markets' },
];

const GOOGLE_NEWS_REGION_FEEDS: Record<NewsRegion, string> = {
  GLOBAL: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',
  US: 'https://news.google.com/rss?hl=en-US&gl=US&ceid=US:en',
  GB: 'https://news.google.com/rss?hl=en-GB&gl=GB&ceid=GB:en',
  IN: 'https://news.google.com/rss?hl=en-IN&gl=IN&ceid=IN:en',
  JP: 'https://news.google.com/rss?hl=en-US&gl=JP&ceid=JP:en',
  DE: 'https://news.google.com/rss?hl=en-US&gl=DE&ceid=DE:en',
};

export const CACHE_TTL_MS = 10 * 60 * 1000;
export const SUMMARY_TTL_MS = 30 * 60 * 1000;
const PRIMARY_MODEL = 'gemini-4-hydrogen';
const FALLBACK_MODEL = 'gemini-3.1-flash-lite';

export interface RegionCacheEntry {
  timestamp: number;
  articles: ServerArticle[];
  digestRunning: boolean;
  digestCompleted: number;
  digestTotal: number;
  digestError?: string;
}

export const regionCache = new Map<NewsRegion, RegionCacheEntry>();
export const summaryCache = new Map<string, { timestamp: number; summary: ArticleSummary }>();

export function parseRegion(raw: unknown): NewsRegion {
  const upper = String(raw ?? 'GLOBAL').toUpperCase() as NewsRegion;
  return VALID_REGIONS.includes(upper) ? upper : 'GLOBAL';
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error('MISSING_API_KEY');
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function is503Overload(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('503') || msg.includes('UNAVAILABLE') || msg.includes('high demand');
}

function is429Quota(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return msg.includes('429') || msg.includes('RESOURCE_EXHAUSTED');
}

export async function callGeminiWithFallback<T>(
  runner: (model: string) => Promise<T>
): Promise<{ result: T; modelUsed: string }> {
  try {
    const result = await runner(PRIMARY_MODEL);
    return { result, modelUsed: PRIMARY_MODEL };
  } catch (err) {
    if (is503Overload(err)) {
      await sleep(900);
      try {
        const result = await runner(FALLBACK_MODEL);
        return { result, modelUsed: FALLBACK_MODEL };
      } catch (fallbackErr) {
        if (is503Overload(fallbackErr)) {
          await sleep(1500);
          const result = await runner(FALLBACK_MODEL);
          return { result, modelUsed: FALLBACK_MODEL };
        }
        throw fallbackErr;
      }
    }
    throw err;
  }
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_m, dec) => String.fromCharCode(Number(dec)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_m, hex) => String.fromCharCode(parseInt(hex, 16)));
}

function stripHtml(raw: unknown): string {
  if (typeof raw !== 'string') {
    if (raw && typeof raw === 'object' && '#text' in raw) {
      return stripHtml((raw as Record<string, unknown>)['#text']);
    }
    return '';
  }
  return decodeHtmlEntities(
    raw
      .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim()
  );
}

export function isSafePublicUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '0.0.0.0' ||
      host === '::1' ||
      host.endsWith('.local') ||
      host.endsWith('.internal') ||
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      /^169\.254\./.test(host)
    ) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

function extractImageFromItem(item: Record<string, unknown>): string | undefined {
  const mediaThumb = item['media:thumbnail'] as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
  if (mediaThumb) {
    const first = Array.isArray(mediaThumb) ? mediaThumb[0] : mediaThumb;
    const url = first?.['@_url'];
    if (typeof url === 'string' && isSafePublicUrl(url)) return url;
  }
  const mediaContent = item['media:content'] as Record<string, unknown> | Array<Record<string, unknown>> | undefined;
  if (mediaContent) {
    const first = Array.isArray(mediaContent) ? mediaContent[0] : mediaContent;
    const url = first?.['@_url'];
    if (typeof url === 'string' && isSafePublicUrl(url)) return url;
  }
  const enclosure = item.enclosure as Record<string, unknown> | undefined;
  if (enclosure && typeof enclosure['@_url'] === 'string') {
    const type = String(enclosure['@_type'] ?? '');
    if ((!type || type.startsWith('image/')) && isSafePublicUrl(enclosure['@_url'])) {
      return enclosure['@_url'];
    }
  }
  return undefined;
}

function makeStableId(url: string, title: string): string {
  const seed = `${url}|${title}`;
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i++) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return `art_${(hash >>> 0).toString(36)}`;
}

function normalizeDate(raw: unknown): string {
  if (typeof raw !== 'string' || !raw.trim()) {
    return new Date().toISOString();
  }
  const parsed = new Date(raw);
  return Number.isNaN(parsed.getTime()) ? new Date().toISOString() : parsed.toISOString();
}

function inferCategory(text: string): NewsCategory {
  const lower = text.toLowerCase();
  if (/(ai|openai|google|apple|microsoft|chip|nvidia|cyber|software|tech|iphone|android|robot)/.test(lower)) {
    return 'Technology';
  }
  if (/(stock|market|fed|inflation|bank|economy|gdp|tariff|oil|crypto|bitcoin|earnings|shares)/.test(lower)) {
    return 'Markets';
  }
  if (/(climate|nasa|space|physics|cancer|vaccine|genome|earthquake|comet|solar|study|research)/.test(lower)) {
    return 'Science';
  }
  return 'World';
}

async function fetchGoogleTrends(geo: string, regionTag: NewsRegion): Promise<ServerArticle[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const url = `https://trends.google.com/trending/rss?geo=${encodeURIComponent(geo)}`;
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TheDispatchNewsReader/1.0)',
        Accept: 'application/rss+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) {
      throw new Error(`Google Trends ${geo} responded ${res.status}`);
    }
    const xml = await res.text();
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      trimValues: true,
    });
    const doc = parser.parse(xml) as Record<string, unknown>;
    const rss = doc.rss as Record<string, unknown> | undefined;
    const channel = rss?.channel as Record<string, unknown> | undefined;
    const rawItems = channel?.item
      ? Array.isArray(channel.item)
        ? channel.item
        : [channel.item]
      : [];

    const results: ServerArticle[] = [];
    for (const rawItem of rawItems.slice(0, 10)) {
      if (!rawItem || typeof rawItem !== 'object') continue;
      const item = rawItem as Record<string, unknown>;
      const topicTitle = stripHtml(item.title);
      if (!topicTitle) continue;

      const traffic = stripHtml(item['ht:approx_traffic']);
      const newsItemsRaw = item['ht:news_item'];
      const newsItems = Array.isArray(newsItemsRaw)
        ? newsItemsRaw
        : newsItemsRaw
          ? [newsItemsRaw]
          : [];
      const leadNews = newsItems[0] as Record<string, unknown> | undefined;

      const newsTitle = stripHtml(leadNews?.['ht:news_item_title']);
      const newsUrl = stripHtml(leadNews?.['ht:news_item_url']);
      const newsSource = stripHtml(leadNews?.['ht:news_item_source']);
      const newsPic = stripHtml(leadNews?.['ht:news_item_picture']) || stripHtml(item['ht:picture']);

      const relatedHeadlines: string[] = [];
      const relatedSources: GroundingSource[] = [];
      for (const n of newsItems.slice(0, 4)) {
        const nObj = n as Record<string, unknown>;
        const t = stripHtml(nObj['ht:news_item_title']);
        const u = stripHtml(nObj['ht:news_item_url']);
        const s = stripHtml(nObj['ht:news_item_source']);
        if (t) relatedHeadlines.push(s ? `${t} (${s})` : t);
        if (u && isSafePublicUrl(u)) {
          relatedSources.push({ title: s || t || 'Source', url: u });
        }
      }

      const resolvedUrl =
        newsUrl && isSafePublicUrl(newsUrl)
          ? newsUrl
          : `https://news.google.com/search?q=${encodeURIComponent(topicTitle)}`;
      const resolvedTitle = newsTitle || `${topicTitle} — Trending Global Coverage`;
      const publishedAt = normalizeDate(item.pubDate);

      results.push({
        id: makeStableId(resolvedUrl, topicTitle),
        title: resolvedTitle,
        snippet: newsTitle
          ? `Trending topic "${topicTitle}"${traffic ? ` (${traffic} searches)` : ''}: ${newsTitle}`
          : `Rapidly rising search topic "${topicTitle}"${traffic ? ` with ${traffic} searches` : ''}.`,
        url: resolvedUrl,
        source: newsSource ? `${newsSource} · Trends` : `Google Trends (${geo})`,
        category: inferCategory(`${topicTitle} ${newsTitle}`),
        publishedAt,
        imageUrl: newsPic && isSafePublicUrl(newsPic) ? newsPic : undefined,
        estimatedReadMinutes: 3,
        isTrending: true,
        trendTraffic: traffic || 'Trending',
        region: regionTag,
        extraContext: relatedHeadlines.join('\n'),
        relatedSources: relatedSources.length > 0 ? relatedSources : undefined,
      });
    }
    return results;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchFeed(feed: FeedSource, isTrending = false): Promise<ServerArticle[]> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(feed.url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; TheDispatchNewsReader/1.0)',
        Accept: 'application/rss+xml, application/atom+xml, application/xml, text/xml',
      },
    });
    if (!res.ok) {
      throw new Error(`Feed ${feed.source} responded ${res.status}`);
    }
    const xml = await res.text();
    const parser = new XMLParser({
      ignoreAttributes: false,
      attributeNamePrefix: '@_',
      trimValues: true,
    });
    const doc = parser.parse(xml) as Record<string, unknown>;

    const items: Array<Record<string, unknown>> = [];
    const rss = doc.rss as Record<string, unknown> | undefined;
    const channel = rss?.channel as Record<string, unknown> | undefined;
    if (channel?.item) {
      const rawItems = Array.isArray(channel.item) ? channel.item : [channel.item];
      for (const entry of rawItems) {
        if (entry && typeof entry === 'object') {
          items.push(entry as Record<string, unknown>);
        }
      }
    } else if (doc.feed && typeof doc.feed === 'object') {
      const atomFeed = doc.feed as Record<string, unknown>;
      const rawEntries = Array.isArray(atomFeed.entry)
        ? atomFeed.entry
        : atomFeed.entry
          ? [atomFeed.entry]
          : [];
      for (const entry of rawEntries) {
        if (entry && typeof entry === 'object') {
          items.push(entry as Record<string, unknown>);
        }
      }
    }

    const parsedArticles: ServerArticle[] = [];
    for (const item of items.slice(0, 7)) {
      const title = stripHtml(item.title);
      let link = '';
      if (typeof item.link === 'string') {
        link = item.link.trim();
      } else if (item.link && typeof item.link === 'object') {
        const linkObj = Array.isArray(item.link) ? item.link[0] : item.link;
        link = String((linkObj as Record<string, unknown>)?.['@_href'] ?? '').trim();
      }
      if (!title || !link || !isSafePublicUrl(link)) continue;

      const rawDesc =
        item.description ??
        item.summary ??
        item['content:encoded'] ??
        item.content ??
        '';
      let snippet = stripHtml(rawDesc);
      if (snippet.length > 260) {
        snippet = `${snippet.slice(0, 257).trim()}...`;
      }

      const publishedAt = normalizeDate(item.pubDate ?? item.published ?? item.updated);
      const imageUrl = extractImageFromItem(item);
      const estimatedReadMinutes = Math.max(2, Math.min(8, Math.round(title.length / 22) + 2));

      parsedArticles.push({
        id: makeStableId(link, title),
        title,
        snippet: snippet || 'Live global dispatch ready for automated Gemini briefing.',
        url: link,
        source: feed.source,
        category: feed.category === 'World' ? inferCategory(title) : feed.category,
        publishedAt,
        imageUrl,
        estimatedReadMinutes,
        isTrending,
      });
    }
    return parsedArticles;
  } finally {
    clearTimeout(timeout);
  }
}

function extractReadableTextFromHtml(html: string): { title?: string; text: string } {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const ogTitleMatch = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)["']/i);
  const pageTitle = stripHtml(ogTitleMatch?.[1] ?? titleMatch?.[1] ?? '');

  const cleaned = html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    .replace(/<svg[\s\S]*?<\/svg>/gi, ' ')
    .replace(/<nav[\s\S]*?<\/nav>/gi, ' ')
    .replace(/<footer[\s\S]*?<\/footer>/gi, ' ')
    .replace(/<aside[\s\S]*?<\/aside>/gi, ' ');

  const articleMatch = cleaned.match(/<article[^>]*>([\s\S]*?)<\/article>/i);
  const mainMatch = cleaned.match(/<main[^>]*>([\s\S]*?)<\/main>/i);
  const targetSection = articleMatch?.[1] ?? mainMatch?.[1] ?? cleaned;

  const paragraphs: string[] = [];
  const pRegex = /<(?:p|h1|h2|h3|li)[^>]*>([\s\S]*?)<\/(?:p|h1|h2|h3|li)>/gi;
  let match: RegExpExecArray | null;
  while ((match = pRegex.exec(targetSection)) !== null) {
    const line = stripHtml(match[1]);
    if (line.length >= 35) {
      paragraphs.push(line);
    }
  }

  let text = paragraphs.join('\n\n');
  if (text.length < 300) {
    text = stripHtml(targetSection);
  }
  if (text.length > 18000) {
    text = text.slice(0, 18000);
  }
  return { title: pageTitle || undefined, text };
}

async function fetchArticleContent(url: string): Promise<{ title?: string; text: string }> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
      },
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('text/plain')) {
      throw new Error('Unsupported content type');
    }
    const raw = await res.text();
    if (contentType.includes('text/plain')) {
      return { text: raw.slice(0, 18000) };
    }
    return extractReadableTextFromHtml(raw);
  } finally {
    clearTimeout(timeout);
  }
}

export function formatGeminiError(err: unknown): { status: number; message: string } {
  const rawMessage = err instanceof Error ? err.message : String(err);
  if (rawMessage === 'MISSING_API_KEY') {
    return {
      status: 400,
      message:
        'Gemini API key is not configured. Add GEMINI_API_KEY in your environment secrets.',
    };
  }
  if (rawMessage.includes('API_KEY_INVALID') || rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED')) {
    return {
      status: 403,
      message: 'Gemini API key was rejected. Please verify GEMINI_API_KEY.',
    };
  }
  if (is503Overload(err)) {
    return {
      status: 503,
      message:
        'Gemini models are experiencing temporary high demand right now. Click Retry Summaries in a moment.',
    };
  }
  if (is429Quota(err)) {
    return {
      status: 429,
      message:
        'Gemini free-tier rate limit reached. Wait a few seconds and click Retry Summaries.',
    };
  }
  return {
    status: 500,
    message: 'Unable to complete the Gemini summary right now. Please try again shortly.',
  };
}

const summarySchema = {
  type: Type.OBJECT,
  properties: {
    headline: { type: Type.STRING },
    executiveTakeaway: { type: Type.STRING },
    keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
    whyItMatters: { type: Type.STRING },
    notableFigures: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          label: { type: Type.STRING },
          detail: { type: Type.STRING },
        },
        required: ['label', 'detail'],
      },
    },
    topics: { type: Type.ARRAY, items: { type: Type.STRING } },
  },
  required: ['headline', 'executiveTakeaway', 'keyPoints', 'whyItMatters', 'notableFigures', 'topics'],
};

const batchDigestSchema = {
  type: Type.OBJECT,
  properties: {
    briefs: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          articleId: { type: Type.STRING },
          headline: { type: Type.STRING },
          executiveTakeaway: { type: Type.STRING },
          keyPoints: { type: Type.ARRAY, items: { type: Type.STRING } },
          whyItMatters: { type: Type.STRING },
          notableFigures: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                label: { type: Type.STRING },
                detail: { type: Type.STRING },
              },
              required: ['label', 'detail'],
            },
          },
          topics: { type: Type.ARRAY, items: { type: Type.STRING } },
        },
        required: [
          'articleId',
          'headline',
          'executiveTakeaway',
          'keyPoints',
          'whyItMatters',
          'notableFigures',
          'topics',
        ],
      },
    },
  },
  required: ['briefs'],
};

function depthInstructions(depth: SummaryDepth): string {
  if (depth === 'brief') {
    return 'Keep it ultra-concise: 3 short keyPoints (1 sentence each), a 1-sentence executiveTakeaway, and a 2-sentence whyItMatters.';
  }
  if (depth === 'deep') {
    return 'Provide a thorough analytical brief: 5 to 6 rich keyPoints with specific evidence, a 2-sentence executiveTakeaway, and a detailed 3-4 sentence whyItMatters.';
  }
  return 'Provide a balanced editorial brief: 4 clear keyPoints, a crisp 1-2 sentence executiveTakeaway, and a 2-3 sentence whyItMatters.';
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

function extractGroundingSources(response: unknown): GroundingSource[] {
  const resp = response as {
    candidates?: Array<{
      groundingMetadata?: {
        groundingChunks?: Array<{
          web?: { uri?: string; title?: string };
        }>;
      };
    }>;
  };
  const chunks = resp?.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
  const seen = new Set<string>();
  const sources: GroundingSource[] = [];
  for (const chunk of chunks) {
    const uri = chunk?.web?.uri;
    const title = chunk?.web?.title;
    if (uri && isSafePublicUrl(uri) && !seen.has(uri)) {
      seen.add(uri);
      sources.push({
        title: title?.trim() || new URL(uri).hostname.replace(/^www\./, ''),
        url: uri,
      });
    }
    if (sources.length >= 4) break;
  }
  return sources;
}

function parseJsonFromGemini<T = {
  headline: string;
  executiveTakeaway: string;
  keyPoints: string[];
  whyItMatters: string;
  notableFigures: NotableFigure[];
  topics: string[];
}>(rawText: string): T {
  const cleaned = rawText
    .replace(/^```json\s*/i, '')
    .replace(/^```\s*/i, '')
    .replace(/\s*```$/i, '')
    .trim();
  const match = cleaned.match(/\{[\s\S]*\}/);
  if (!match) {
    throw new Error('Could not parse structured summary JSON');
  }
  return JSON.parse(match[0]) as T;
}

function buildSummaryObject(params: {
  parsed: {
    headline?: string;
    executiveTakeaway?: string;
    keyPoints?: string[];
    whyItMatters?: string;
    notableFigures?: NotableFigure[];
    topics?: string[];
  };
  fallbackTitle: string;
  articleText: string;
  depth: SummaryDepth;
  modelUsed: string;
  coverageNote?: string;
  sources?: GroundingSource[];
  usedWebContext?: boolean;
}): ArticleSummary {
  const { parsed, fallbackTitle, articleText, depth, modelUsed, coverageNote, sources, usedWebContext } = params;
  const executiveTakeaway = parsed.executiveTakeaway ?? '';
  const keyPoints = Array.isArray(parsed.keyPoints) ? parsed.keyPoints : [];
  const whyItMatters = parsed.whyItMatters ?? '';

  const summaryWords =
    countWords(executiveTakeaway) +
    keyPoints.reduce((acc, pt) => acc + countWords(pt), 0) +
    countWords(whyItMatters);
  const originalWords =
    articleText.length >= 350
      ? countWords(articleText)
      : usedWebContext || (sources && sources.length > 0)
        ? Math.max(summaryWords * 4, 650)
        : Math.max(countWords(articleText), 140);
  const savedMinutes = Math.max(1, Math.round((originalWords - summaryWords) / 210));

  const contextForQa =
    articleText.length >= 350
      ? articleText.slice(0, 12000)
      : [parsed.headline || fallbackTitle, executiveTakeaway, ...keyPoints, whyItMatters].join('\n');

  return {
    headline: parsed.headline || fallbackTitle || 'Editorial Brief',
    executiveTakeaway,
    keyPoints,
    whyItMatters,
    notableFigures: Array.isArray(parsed.notableFigures) ? parsed.notableFigures : [],
    topics: Array.isArray(parsed.topics) ? parsed.topics.slice(0, 4) : [],
    originalWordCount: originalWords,
    summaryWordCount: summaryWords,
    readTimeSavedMinutes: savedMinutes,
    coverageNote,
    depth,
    generatedAt: new Date().toISOString(),
    articleContext: contextForQa,
    modelUsed,
    sources: sources && sources.length > 0 ? sources : undefined,
  };
}

export async function generateSummaryForInput(params: {
  url?: string;
  text?: string;
  title?: string;
  source?: string;
  depth: SummaryDepth;
}): Promise<ArticleSummary> {
  const ai = getGeminiClient();
  const depth = params.depth;
  const rawUrl = params.url?.trim() ?? '';
  let articleText = params.text?.trim() ?? '';
  let resolvedTitle = params.title?.trim() ?? '';
  const providedSource = params.source?.trim() ?? '';
  let coverageNote: string | undefined;
  let usedWebContext = false;
  let modelUsed = PRIMARY_MODEL;
  let groundingSources: GroundingSource[] = [];

  if (
    rawUrl &&
    articleText.length < 400 &&
    !rawUrl.includes('news.google.com/rss') &&
    !rawUrl.includes('news.google.com/search')
  ) {
    try {
      const fetched = await fetchArticleContent(rawUrl);
      if (fetched.title && !resolvedTitle) {
        resolvedTitle = fetched.title;
      }
      if (fetched.text.length >= 300) {
        articleText = fetched.text;
      }
    } catch {
      // Will fall back to urlContext / Search Grounding / excerpt
    }
  }

  let parsedSummary: {
    headline: string;
    executiveTakeaway: string;
    keyPoints: string[];
    whyItMatters: string;
    notableFigures: NotableFigure[];
    topics: string[];
  };

  if (articleText.length >= 300) {
    const prompt = [
      'You are an editorial news desk editor writing a neutral, factual brief.',
      depthInstructions(depth),
      'Do not invent facts, numbers, or quotes not present in the source text.',
      resolvedTitle ? `Original Headline: ${resolvedTitle}` : '',
      providedSource ? `Source: ${providedSource}` : '',
      `Article Text:\n${articleText}`,
    ]
      .filter(Boolean)
      .join('\n\n');

    const { result, modelUsed: used } = await callGeminiWithFallback((model) =>
      ai.models.generateContent({
        model,
        contents: prompt,
        config: {
          systemInstruction:
            'Produce accurate, clear, jargon-free journalism briefs strictly grounded in the provided article.',
          responseMimeType: 'application/json',
          responseSchema: summarySchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );
    modelUsed = used;
    parsedSummary = parseJsonFromGemini(result.text ?? '{}');
  } else if (rawUrl && !rawUrl.includes('news.google.com/search')) {
    try {
      const urlPrompt = [
        `Read and summarize the news article at ${rawUrl}.`,
        resolvedTitle ? `Known Headline: ${resolvedTitle}` : '',
        articleText ? `Excerpt: ${articleText}` : '',
        depthInstructions(depth),
        'Return ONLY valid JSON matching keys: headline (string), executiveTakeaway (string), keyPoints (string[]), whyItMatters (string), notableFigures ({label, detail}[]), topics (string[]).',
      ]
        .filter(Boolean)
        .join('\n\n');

      const { result, modelUsed: used } = await callGeminiWithFallback((model) =>
        ai.models.generateContent({
          model,
          contents: urlPrompt,
          config: {
            tools: [{ urlContext: {} }],
            thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          },
        })
      );
      modelUsed = used;
      parsedSummary = parseJsonFromGemini(result.text ?? '');
      usedWebContext = true;
    } catch (err) {
      if (is429Quota(err) || is503Overload(err)) throw err;
      if (resolvedTitle || articleText.length >= 30) {
        try {
          const searchPrompt = [
            `Research the verified news coverage on: "${resolvedTitle || articleText}".`,
            providedSource ? `Wire Source: ${providedSource}` : '',
            articleText ? `Context: ${articleText}` : '',
            depthInstructions(depth),
            'Return ONLY valid JSON with keys: headline, executiveTakeaway, keyPoints, whyItMatters, notableFigures, topics.',
          ]
            .filter(Boolean)
            .join('\n\n');

          const { result, modelUsed: used } = await callGeminiWithFallback((model) =>
            ai.models.generateContent({
              model,
              contents: searchPrompt,
              config: {
                tools: [{ googleSearch: {} }],
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
            })
          );
          modelUsed = used;
          groundingSources = extractGroundingSources(result);
          parsedSummary = parseJsonFromGemini(result.text ?? '');
          usedWebContext = true;
        } catch (searchErr) {
          if (is429Quota(searchErr) || is503Overload(searchErr)) throw searchErr;
          coverageNote =
            'Summarized from dispatch excerpt because the publisher restricts automated full-page access.';
          const { result, modelUsed: used } = await callGeminiWithFallback((model) =>
            ai.models.generateContent({
              model,
              contents: [
                'Summarize the available news dispatch details accurately without inventing extra facts.',
                depthInstructions(depth),
                resolvedTitle ? `Headline: ${resolvedTitle}` : '',
                articleText ? `Excerpt: ${articleText}` : '',
              ]
                .filter(Boolean)
                .join('\n\n'),
              config: {
                responseMimeType: 'application/json',
                responseSchema: summarySchema,
                thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
              },
            })
          );
          modelUsed = used;
          parsedSummary = parseJsonFromGemini(result.text ?? '{}');
        }
      } else {
        throw new Error('UNREADABLE_URL');
      }
    }
  } else {
    const { result, modelUsed: used } = await callGeminiWithFallback((model) =>
      ai.models.generateContent({
        model,
        contents: [
          depthInstructions(depth),
          'Summarize the provided news dispatch or topic accurately in English without adding unsupported facts.',
          resolvedTitle ? `Headline: ${resolvedTitle}` : '',
          articleText,
        ]
          .filter(Boolean)
          .join('\n\n'),
        config: {
          responseMimeType: 'application/json',
          responseSchema: summarySchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );
    modelUsed = used;
    parsedSummary = parseJsonFromGemini(result.text ?? '{}');
  }

  return buildSummaryObject({
    parsed: parsedSummary,
    fallbackTitle: resolvedTitle,
    articleText,
    depth,
    modelUsed,
    coverageNote,
    sources: groundingSources,
    usedWebContext,
  });
}

export async function runAutomatedDigestForRegion(region: NewsRegion): Promise<void> {
  const entry = regionCache.get(region);
  if (!entry || entry.digestRunning) return;

  let ai: GoogleGenAI;
  try {
    ai = getGeminiClient();
  } catch (err) {
    entry.digestRunning = false;
    entry.digestError = formatGeminiError(err).message;
    return;
  }

  const targets = entry.articles.slice(0, AUTO_DIGEST_LIMIT);
  const missingTargets = targets.filter((a) => {
    const cached = summaryCache.get(`${a.id}:standard`);
    if (cached && Date.now() - cached.timestamp < SUMMARY_TTL_MS) {
      a.autoSummary = cached.summary;
      return false;
    }
    return true;
  });

  if (missingTargets.length === 0) {
    entry.digestRunning = false;
    entry.digestCompleted = targets.length;
    entry.digestTotal = targets.length;
    return;
  }

  entry.digestRunning = true;
  entry.digestCompleted = targets.length - missingTargets.length;
  entry.digestTotal = targets.length;
  entry.digestError = undefined;

  try {
    const enriched = await Promise.all(
      missingTargets.map(async (art) => {
        let fetchedText = '';
        if (art.url && !art.url.includes('news.google.com/search')) {
          try {
            const page = await fetchArticleContent(art.url);
            fetchedText = page.text.slice(0, 2400);
          } catch {
            // Fall back to RSS snippet + Google Trends related headlines
          }
        }
        const combinedContext = [
          `Headline: ${art.title}`,
          `Source: ${art.source}`,
          art.trendTraffic ? `Search Trend Volume: ${art.trendTraffic}` : '',
          art.extraContext ? `Related Wire Coverage:\n${art.extraContext}` : '',
          fetchedText ? `Article Text:\n${fetchedText}` : `Wire Excerpt: ${art.snippet}`,
        ]
          .filter(Boolean)
          .join('\n');

        return { article: art, contextText: combinedContext, fetchedLength: fetchedText.length };
      })
    );

    const batchPrompt = [
      'You are the chief editor of The Dispatch, an international broadsheet.',
      'For each of the following trending global news dispatches, produce a crisp, accurate, neutral English editorial brief strictly grounded in the provided reporting.',
      'For every item: return articleId (matching the exact ID given), headline (concise English editorial headline), executiveTakeaway (1-2 sentences), keyPoints (3-4 factual points), whyItMatters (2 sentences explaining stakes/context), notableFigures (up to 2 concrete facts/numbers/entities), and topics (2-3 labels).',
      'Dispatches:',
      ...enriched.map(
        (item, idx) => `--- ITEM ${idx + 1} (articleId: ${item.article.id}) ---\n${item.contextText}`
      ),
    ].join('\n\n');

    const { result, modelUsed } = await callGeminiWithFallback((model) =>
      ai.models.generateContent({
        model,
        contents: batchPrompt,
        config: {
          systemInstruction:
            'Write clear, verified English journalism briefs strictly grounded in the provided dispatch materials. Never invent unverified numbers or quotes.',
          responseMimeType: 'application/json',
          responseSchema: batchDigestSchema,
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      })
    );

    const parsedBatch = parseJsonFromGemini<{
      briefs?: Array<{
        articleId: string;
        headline: string;
        executiveTakeaway: string;
        keyPoints: string[];
        whyItMatters: string;
        notableFigures: NotableFigure[];
        topics: string[];
      }>;
    }>(result.text ?? '{"briefs":[]}');

    const byId = new Map((parsedBatch.briefs ?? []).map((b) => [b.articleId, b]));
    for (const item of enriched) {
      const brief = byId.get(item.article.id);
      if (brief) {
        const summary = buildSummaryObject({
          parsed: brief,
          fallbackTitle: item.article.title,
          articleText: item.contextText,
          depth: 'standard',
          modelUsed,
          sources: item.article.relatedSources,
          usedWebContext: item.fetchedLength > 300,
        });
        summaryCache.set(`${item.article.id}:standard`, { timestamp: Date.now(), summary });
        item.article.autoSummary = summary;
        entry.digestCompleted += 1;
      }
    }
  } catch (err) {
    entry.digestError = formatGeminiError(err).message;
  } finally {
    entry.digestRunning = false;
  }
}

export async function loadRegionArticles(region: NewsRegion): Promise<ServerArticle[]> {
  const trendGeos = region === 'GLOBAL' ? ['US', 'GB', 'IN'] : [region];
  const googleNewsUrl = GOOGLE_NEWS_REGION_FEEDS[region];

  const feedPromises: Array<Promise<ServerArticle[]>> = [
    ...trendGeos.map((geo) => fetchGoogleTrends(geo, region)),
    fetchFeed({ url: googleNewsUrl, source: `Google News (${region})`, category: 'World' }, true),
    ...FEED_SOURCES.map((source) => fetchFeed(source, false)),
  ];

  const settled = await Promise.allSettled(feedPromises);
  const allArticles: ServerArticle[] = [];
  const seenUrls = new Set<string>();
  const seenTitles = new Set<string>();

  for (const result of settled) {
    if (result.status === 'fulfilled') {
      for (const article of result.value) {
        const normTitle = article.title.toLowerCase().slice(0, 64);
        if (!seenUrls.has(article.url) && !seenTitles.has(normTitle)) {
          seenUrls.add(article.url);
          seenTitles.add(normTitle);

          const cachedSummary = summaryCache.get(`${article.id}:standard`);
          if (cachedSummary && Date.now() - cachedSummary.timestamp < SUMMARY_TTL_MS) {
            article.autoSummary = cachedSummary.summary;
          }

          allArticles.push(article);
        }
      }
    }
  }

  allArticles.sort((a, b) => {
    const aTrend = a.isTrending ? 1 : 0;
    const bTrend = b.isTrending ? 1 : 0;
    if (aTrend !== bTrend) return bTrend - aTrend;
    return new Date(b.publishedAt).getTime() - new Date(a.publishedAt).getTime();
  });

  return allArticles;
}

export async function askArticleQuestion(params: {
  articleTitle?: string;
  articleContext?: string;
  question: string;
}): Promise<string> {
  const ai = getGeminiClient();
  const { result } = await callGeminiWithFallback((model) =>
    ai.models.generateContent({
      model,
      contents: [
        `Article Title: ${params.articleTitle || 'News Article'}`,
        `Article Source Context:\n${(params.articleContext || '').slice(0, 12000)}`,
        `Reader Question: ${params.question}`,
      ].join('\n\n'),
      config: {
        systemInstruction:
          'Answer the reader question concisely in 2 to 4 plain sentences based strictly on the provided article context. If the context does not mention the detail asked about, say so clearly.',
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    })
  );
  return (result.text ?? '').trim();
}
