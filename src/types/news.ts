export type NewsCategory = 'All' | 'World' | 'Technology' | 'Science' | 'Markets';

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

export interface NewsArticle {
  id: string;
  title: string;
  snippet: string;
  url: string;
  source: string;
  category: Exclude<NewsCategory, 'All'>;
  publishedAt: string;
  imageUrl?: string;
  estimatedReadMinutes: number;
  isTrending?: boolean;
  trendTraffic?: string;
  region?: NewsRegion;
  autoSummary?: ArticleSummary;
}

export interface SavedBrief {
  id: string;
  article: NewsArticle;
  summary: ArticleSummary;
  savedAt: string;
}
