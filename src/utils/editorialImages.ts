import { NewsCategory } from '../types/news';

export const CATEGORY_FALLBACK_IMAGES: Record<Exclude<NewsCategory, 'All'>, string> = {
  World: '/src/assets/images/editorial_lead_global_1796817191834.jpg',
  Technology: '/src/assets/images/editorial_tech_computing_1796817191864.jpg',
  Science: '/src/assets/images/editorial_science_climate_1796817194420.jpg',
  Markets: '/src/assets/images/editorial_markets_archive_1796817194286.jpg',
};

export function formatRelativeTime(isoDate: string): string {
  const date = new Date(isoDate);
  if (Number.isNaN(date.getTime())) return 'Today';
  const diffMs = Date.now() - date.getTime();
  const diffMins = Math.max(1, Math.floor(diffMs / 60000));
  if (diffMins < 60) return `${diffMins}m ago`;
  const diffHours = Math.floor(diffMins / 60);
  if (diffHours < 24) return `${diffHours}h ago`;
  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 7) return `${diffDays}d ago`;
  return date.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function formatDateline(): string {
  return new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
    year: 'numeric',
  });
}
