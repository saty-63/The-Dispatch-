import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  AUTO_DIGEST_LIMIT,
  CACHE_TTL_MS,
  SUMMARY_TTL_MS,
  askArticleQuestion,
  formatGeminiError,
  generateSummaryForInput,
  isSafePublicUrl,
  loadRegionArticles,
  parseRegion,
  regionCache,
  runAutomatedDigestForRegion,
  summaryCache,
  type RegionCacheEntry,
  type SummaryDepth,
} from './lib/newsEngine.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '1mb' }));

  app.get('/api/news', async (req: Request, res: Response) => {
    try {
      const region = parseRegion(req.query.region);
      const forceRefresh = req.query.refresh === '1';

      const existing = regionCache.get(region);
      if (!forceRefresh && existing && Date.now() - existing.timestamp < CACHE_TTL_MS) {
        if (
          !existing.digestRunning &&
          existing.articles.slice(0, AUTO_DIGEST_LIMIT).some((a) => !a.autoSummary) &&
          !existing.digestError
        ) {
          void runAutomatedDigestForRegion(region);
        }
        res.json({
          region,
          articles: existing.articles,
          fetchedAt: new Date(existing.timestamp).toISOString(),
          cached: true,
          digestRunning: existing.digestRunning,
          digestCompleted: existing.digestCompleted,
          digestTotal: existing.digestTotal,
          digestError: existing.digestError,
        });
        return;
      }

      const articles = await loadRegionArticles(region);
      if (articles.length === 0) {
        res.status(502).json({
          error:
            'Unable to reach live trending feeds right now. You can still paste any topic or article URL using Summarize URL.',
        });
        return;
      }

      const entry: RegionCacheEntry = {
        timestamp: Date.now(),
        articles,
        digestRunning: false,
        digestCompleted: articles.slice(0, AUTO_DIGEST_LIMIT).filter((a) => Boolean(a.autoSummary)).length,
        digestTotal: Math.min(AUTO_DIGEST_LIMIT, articles.length),
      };
      regionCache.set(region, entry);

      void runAutomatedDigestForRegion(region);

      res.json({
        region,
        articles: entry.articles,
        fetchedAt: new Date(entry.timestamp).toISOString(),
        cached: false,
        digestRunning: entry.digestRunning,
        digestCompleted: entry.digestCompleted,
        digestTotal: entry.digestTotal,
        digestError: entry.digestError,
      });
    } catch (err) {
      console.error('News feed error:', err);
      res.status(500).json({ error: 'Unexpected error loading global trending wire.' });
    }
  });

  app.post('/api/digest/retry', async (req: Request, res: Response) => {
    const region = parseRegion((req.body as { region?: string })?.region);
    let entry = regionCache.get(region);
    if (!entry) {
      const articles = await loadRegionArticles(region);
      entry = {
        timestamp: Date.now(),
        articles,
        digestRunning: false,
        digestCompleted: 0,
        digestTotal: Math.min(AUTO_DIGEST_LIMIT, articles.length),
      };
      regionCache.set(region, entry);
    }
    if (!entry.digestRunning) {
      entry.digestError = undefined;
      void runAutomatedDigestForRegion(region);
    }
    res.json({ started: true });
  });

  app.post('/api/summarize', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        articleId?: string;
        url?: string;
        text?: string;
        title?: string;
        source?: string;
        depth?: SummaryDepth;
        force?: boolean;
      };
      const depth: SummaryDepth =
        body.depth === 'brief' || body.depth === 'deep' ? body.depth : 'standard';
      const rawUrl = typeof body.url === 'string' ? body.url.trim() : '';
      const rawText = typeof body.text === 'string' ? body.text.trim() : '';
      const providedTitle = typeof body.title === 'string' ? body.title.trim() : '';
      const providedSource = typeof body.source === 'string' ? body.source.trim() : '';
      const articleId = typeof body.articleId === 'string' ? body.articleId.trim() : '';

      if (!rawUrl && !rawText) {
        res.status(400).json({ error: 'Provide either an article URL or article text to summarize.' });
        return;
      }

      if (rawUrl && !isSafePublicUrl(rawUrl)) {
        res.status(400).json({ error: 'Please enter a valid public http:// or https:// article URL.' });
        return;
      }

      if (articleId && !body.force) {
        const cached = summaryCache.get(`${articleId}:${depth}`);
        if (cached && Date.now() - cached.timestamp < SUMMARY_TTL_MS) {
          res.json({ summary: cached.summary });
          return;
        }
      }

      const summary = await generateSummaryForInput({
        url: rawUrl,
        text: rawText,
        title: providedTitle,
        source: providedSource,
        depth,
      });

      if (articleId) {
        summaryCache.set(`${articleId}:${depth}`, { timestamp: Date.now(), summary });
      }

      res.json({ summary });
    } catch (err) {
      if (err instanceof Error && err.message === 'UNREADABLE_URL') {
        res.status(422).json({
          error:
            'This publisher blocks automated reading and no article text was provided. Try pasting the article text directly instead.',
        });
        return;
      }
      console.error('Summarize error:', err);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.post('/api/ask', async (req: Request, res: Response) => {
    try {
      const body = req.body as {
        articleTitle?: string;
        articleContext?: string;
        question?: string;
      };
      const question = typeof body.question === 'string' ? body.question.trim() : '';
      const articleContext = typeof body.articleContext === 'string' ? body.articleContext.trim() : '';
      const articleTitle = typeof body.articleTitle === 'string' ? body.articleTitle.trim() : '';

      if (!question) {
        res.status(400).json({ error: 'Please enter a question about this story.' });
        return;
      }

      const answer = await askArticleQuestion({
        articleTitle,
        articleContext,
        question,
      });

      res.json({ answer });
    } catch (err) {
      console.error('Q&A error:', err);
      const formatted = formatGeminiError(err);
      res.status(formatted.status).json({ error: formatted.message });
    }
  });

  app.use('/api', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: express.NextFunction) => {
    console.error('Unhandled server error:', err);
    if (res.headersSent) return;
    res.status(500).json({ error: 'Unexpected server error. Please try again.' });
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`The Dispatch running at http://localhost:${port}`);
  });
}

startServer();
