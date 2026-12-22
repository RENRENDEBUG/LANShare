export function ProgressBar({
  value,
  paused = false,
  active = false,
  className = '',
}: {
  value: number;
  paused?: boolean;
  active?: boolean;
  className?: string;
}) {
  const clamped = Math.max(0, Math.min(100, Number.isFinite(value) ? value : 0));
  const showSheen = active && !paused && clamped > 0 && clamped < 100;
  return (
    <div
      className={`relative h-2 w-full overflow-hidden rounded-full bg-elevated ${className}`}
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(clamped)}
    >
      <div
        className={`relative h-full overflow-hidden rounded-full transition-[width] duration-300 ease-out ${
          paused ? 'bg-gradient-to-r from-warning to-amber-400' : 'bg-gradient-to-r from-brand via-accent to-sky-400'
        }`}
        style={{ width: `${clamped}%` }}
      >
        {showSheen && (
          <span className="pointer-events-none absolute inset-y-0 right-0 w-10 bg-gradient-to-r from-transparent to-white/40" />
        )}
      </div>
    </div>
  );
}
