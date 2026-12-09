import {
  AUTO_DIGEST_LIMIT,
  CACHE_TTL_MS,
  loadRegionArticles,
  parseRegion,
  regionCache,
  runAutomatedDigestForRegion,
  type RegionCacheEntry,
} from '../lib/newsEngine.js';

interface VercelReq {
  query?: Record<string, string | string[] | undefined>;
}

interface VercelRes {
  status(code: number): VercelRes;
  json(body: unknown): void;
}

export default async function handler(req: VercelReq, res: VercelRes) {
  try {
    const region = parseRegion(req.query?.region);
    const forceRefresh = req.query?.refresh === '1';

    let entry = regionCache.get(region);
    if (forceRefresh || !entry || Date.now() - entry.timestamp >= CACHE_TTL_MS) {
      const articles = await loadRegionArticles(region);
      if (articles.length === 0) {
        res.status(502).json({
          error:
            'Unable to reach live trending feeds right now. You can still paste any topic or article URL using Summarize URL.',
        });
        return;
      }

      entry = {
        timestamp: Date.now(),
        articles,
        digestRunning: false,
        digestCompleted: articles.slice(0, AUTO_DIGEST_LIMIT).filter((a) => Boolean(a.autoSummary)).length,
        digestTotal: Math.min(AUTO_DIGEST_LIMIT, articles.length),
      };
      regionCache.set(region, entry);
    }

    // On serverless, await the single batched digest call up to 6.5s so summaries return with the response
    if (
      entry.articles.slice(0, AUTO_DIGEST_LIMIT).some((a) => !a.autoSummary) &&
      !entry.digestError
    ) {
      await Promise.race([
        runAutomatedDigestForRegion(region),
        new Promise<void>((resolve) => setTimeout(resolve, 6500)),
      ]);
    }

    const latest: RegionCacheEntry = regionCache.get(region) ?? entry;
    res.status(200).json({
      region,
      articles: latest.articles,
      fetchedAt: new Date(latest.timestamp).toISOString(),
      cached: !forceRefresh,
      digestRunning: latest.digestRunning,
      digestCompleted: latest.digestCompleted,
      digestTotal: latest.digestTotal,
      digestError: latest.digestError,
    });
  } catch (err) {
    console.error('Vercel /api/news error:', err);
    res.status(500).json({ error: 'Unexpected error loading global trending wire.' });
  }
}
