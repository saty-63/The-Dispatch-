import {
  AUTO_DIGEST_LIMIT,
  loadRegionArticles,
  parseRegion,
  regionCache,
  runAutomatedDigestForRegion,
} from '../../lib/newsEngine.js';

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
    const region = parseRegion((req.body ?? {})?.region);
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

    entry.digestError = undefined;
    await runAutomatedDigestForRegion(region);
    res.status(200).json({ started: true, digestError: entry.digestError });
  } catch (err) {
    console.error('Vercel /api/digest/retry error:', err);
    res.status(500).json({ error: 'Unable to retry digest right now.' });
  }
}
