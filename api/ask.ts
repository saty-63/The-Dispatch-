import { askArticleQuestion, formatGeminiError } from '../lib/newsEngine.js';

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

    res.status(200).json({ answer });
  } catch (err) {
    console.error('Vercel /api/ask error:', err);
    const formatted = formatGeminiError(err);
    res.status(formatted.status).json({ error: formatted.message });
  }
}
