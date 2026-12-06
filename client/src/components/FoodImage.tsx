// AI-assisted draft - reviewed by team
// Reusable 4:3 food image component with lazy loading, warm paper skeleton, and hand-drawn cobalt sketch fallback.

import { useEffect, useRef, useState } from 'react';
import { useLanguage } from '../context/LanguageContext';
import { DishSketchIllustration } from './CafeDoodles';

interface FoodImageProps {
  src?: string | null;
  alt: string;
  className?: string;
  dimmed?: boolean;
  overlayLabel?: string;
  compact?: boolean;
  frameless?: boolean;
}

export function FoodImage({
  src,
  alt,
  className = '',
  dimmed = false,
  overlayLabel,
  compact = false,
  frameless = false,
}: FoodImageProps) {
  const { t } = useLanguage();
  const containerRef = useRef<HTMLDivElement>(null);
  const [isNearViewport, setIsNearViewport] = useState<boolean>(
    () => typeof IntersectionObserver === 'undefined'
  );
  const [isLoaded, setIsLoaded] = useState(false);
  const [hasError, setHasError] = useState(false);

  const safeSrc = src && src.startsWith('/images/') ? src : null;

  useEffect(() => {
    setIsLoaded(false);
    setHasError(false);
  }, [safeSrc]);

  useEffect(() => {
    if (isNearViewport || !safeSrc) return;
    const node = containerRef.current;
    if (!node || typeof IntersectionObserver === 'undefined') {
      setIsNearViewport(true);
      return;
    }

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setIsNearViewport(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '200px 0px' }
    );

    observer.observe(node);
    return () => observer.disconnect();
  }, [isNearViewport, safeSrc]);

  const showPlaceholder = !safeSrc || hasError;
  const frameClasses = frameless
    ? 'border-b border-[#E4DDD0]'
    : 'rounded-xl border border-[#E4DDD0]';

  return (
    <div
      ref={containerRef}
      className={`relative aspect-[4/3] w-full overflow-hidden bg-[#FAF7F0] ${frameClasses} ${className}`}
    >
      {showPlaceholder ? (
        <div
          className={`w-full h-full flex flex-col items-center justify-center gap-1.5 bg-[#FAF7F0] px-3 text-center ${
            dimmed ? 'opacity-45 grayscale' : ''
          }`}
        >
          <DishSketchIllustration label={alt} compact={compact} />
          {!compact && (
            <span className="font-script text-lg leading-none text-[#17378C]/80 truncate max-w-full">
              {alt || t('imagePlaceholderLabel')}
            </span>
          )}
        </div>
      ) : (
        <>
          {(!isNearViewport || !isLoaded) && (
            <div
              aria-hidden="true"
              className="absolute inset-0 bg-[#EFE8DA] animate-pulse"
            />
          )}
          {isNearViewport && (
            <img
              src={safeSrc}
              alt={alt}
              width={800}
              height={600}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onLoad={() => setIsLoaded(true)}
              onError={() => {
                setHasError(true);
                setIsLoaded(true);
              }}
              className={`w-full h-full object-cover transition-opacity duration-200 ${
                isLoaded ? (dimmed ? 'opacity-45 grayscale' : 'opacity-100') : 'opacity-0'
              }`}
            />
          )}
        </>
      )}

      {overlayLabel && (
        <div className="absolute inset-0 bg-[#1B243B]/45 flex items-center justify-center p-2">
          <span className="px-3 py-1 rounded-full bg-[#1B243B]/90 text-white text-xs font-semibold tracking-tight whitespace-nowrap">
            {overlayLabel}
          </span>
        </div>
      )}
    </div>
  );
}
