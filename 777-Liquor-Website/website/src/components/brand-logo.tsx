import { useEffect, useState } from "react";
import { PLACEHOLDER_LOGO, getBrandLogoSources } from "../lib/brand-logos";

type BrandLogoProps = {
  brand: string;
  logoSrc?: string | null;
  size?: number;
  className?: string;
  showFallbackBadge?: boolean;
};

function brandInitials(brand: string): string {
  const words = brand
    .replace(/[^a-zA-Z0-9\s]/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (!words.length) return "777";
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0]}${words[1][0]}`.toUpperCase();
}

/**
 * Displays a verified local alcohol brand logo from public/images/brands
 * on a completely clear/transparent background so only the logo shows.
 */
export function BrandLogo({
  brand,
  logoSrc,
  size = 64,
  className,
  showFallbackBadge = false,
}: BrandLogoProps) {
  const initialSources = logoSrc ? [logoSrc, PLACEHOLDER_LOGO] : [PLACEHOLDER_LOGO];
  const [sources, setSources] = useState<string[]>(initialSources);
  const [i, setI] = useState(0);

  useEffect(() => {
    let live = true;
    getBrandLogoSources(brand).then((s) => {
      if (live) {
        const merged = logoSrc ? [logoSrc, ...s.filter((url) => url !== logoSrc)] : s;
        setSources(merged);
        setI(0);
      }
    });
    return () => {
      live = false;
    };
  }, [brand, logoSrc]);

  const next = () => setI((n) => Math.min(n + 1, sources.length - 1));
  const source = sources[i] || PLACEHOLDER_LOGO;
  const isMissing = source === PLACEHOLDER_LOGO || source.endsWith("/placeholder.svg");

  if (isMissing) {
    if (!showFallbackBadge) return null;
    return (
      <div
        className={`inline-flex items-center justify-center rounded-xl border border-slate-700/80 bg-slate-900/60 text-xs font-semibold tracking-wider text-cyan-300 select-none ${className ?? ""}`}
        style={{ width: size, height: size }}
        aria-hidden="true"
      >
        {brandInitials(brand)}
      </div>
    );
  }

  return (
    <span
      className={`inline-flex items-center justify-center bg-transparent p-1 ${className ?? ""}`}
      style={{ minWidth: size, height: size }}
    >
      <img
        src={source}
        alt={`${brand} logo`}
        width={size}
        height={size}
        loading="lazy"
        referrerPolicy="no-referrer"
        className="max-h-full max-w-full object-contain drop-shadow-[0_1px_4px_rgba(0,0,0,0.45)]"
        onError={next}
      />
    </span>
  );
}
