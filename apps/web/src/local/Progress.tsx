export function Progress({ count, minimum, forecast }: { count: number; minimum: number; forecast?: number }) {
  return <div className="lb-progress" aria-hidden="true">
    {Array.from({ length: minimum }, (_, i) => <i key={i} className={
      i < Math.min(count, forecast ?? count) ? "saved" : i < (forecast ?? 0) ? "forecast" : ""
    } />)}
  </div>;
}
