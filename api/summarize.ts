import {
  formatGeminiError,
  generateSummaryForInput,
  isSafePublicUrl,
  summaryCache,
  SUMMARY_TTL_MS,
  type SummaryDepth,
} from '../lib/newsEngine.js';

interface VercelReq {
  method?: string;
  body?: Record<string, unknown>;
}

interface VercelRes {
  status(code: number): VercelRes;
  json(body: unknown): void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  if (req.method !== 'POST') {
    res.status(405).json({ error: 'Method not allowed.' });
    return;
  }

  try {
    const body = (req.body ?? {}) as {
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
        res.status(200).json({ summary: cached.summary });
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

    res.status(200).json({ summary });
  } catch (err) {
    if (err instanceof Error && err.message === 'UNREADABLE_URL') {
      res.status(422).json({
        error:
          'This publisher blocks automated reading and no article text was provided. Try pasting the article text directly instead.',
      });
      return;
    }
    console.error('Vercel /api/summarize error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
}
