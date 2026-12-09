import { useState } from 'react';
import { Newspaper } from 'lucide-react';
import { NewsCategory } from '../types/news';
import { CATEGORY_FALLBACK_IMAGES } from '../utils/editorialImages';

interface ArticleImageProps {
  src?: string;
  category: Exclude<NewsCategory, 'All'>;
  alt: string;
  className?: string;
  preferCurated?: boolean;
}

export function ArticleImage({
  src,
  category,
  alt,
  className = '',
  preferCurated = false,
}: ArticleImageProps) {
  const curatedFallback = CATEGORY_FALLBACK_IMAGES[category];
  const initialSrc = preferCurated ? curatedFallback : src || curatedFallback;
  const [currentSrc, setCurrentSrc] = useState<string>(initialSrc);
  const [failedAll, setFailedAll] = useState<boolean>(false);

  const handleError = () => {
    if (currentSrc !== curatedFallback) {
      setCurrentSrc(curatedFallback);
    } else {
      setFailedAll(true);
    }
  };

  if (failedAll) {
    return (
      <div
        className={`flex flex-col items-center justify-center bg-[#EFEAE0] text-[#57534E] ${className}`}
        role="img"
        aria-label={alt}
      >
        <Newspaper className="h-8 w-8 stroke-[1.25] opacity-60" />
      </div>
    );
  }

  return (
    <img
      src={currentSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      onError={handleError}
      className={`block bg-[#EFEAE0] object-cover ${className}`}
      loading="lazy"
    />
  );
}
