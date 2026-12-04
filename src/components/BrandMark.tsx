/** Original brand mark; keep the accessible brand name next to it. */
export function BrandMark({ className = '' }: { className?: string }) {
  return <img src="/brand/fan-mark.svg" width="48" height="48" alt="" aria-hidden="true" className={className} />;
}

export function BrandWordmark() {
  return <span className="brand-wordmark"><span>Pick</span>Bravo</span>;
}
