import Link from "next/link";

export function Logo({ locale = "en", compact = false }: { locale?: string; compact?: boolean }) {
  return (
    <Link href={`/${locale}`} className="brand" aria-label="OmniAgent.Work">
      <span className="brand-mark" aria-hidden="true">
        <span />
        <span />
        <span />
      </span>
      {compact ? null : (
        <span className="brand-word">
          OmniAgent<span>.Work</span>
        </span>
      )}
    </Link>
  );
}
