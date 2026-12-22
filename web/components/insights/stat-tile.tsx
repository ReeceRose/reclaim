export function StatTile({
  label,
  value,
  sub,
  tone,
}: {
  label: string;
  value: string;
  sub?: string;
  tone?: string;
}) {
  return (
    <div>
      <div className="text-xs text-muted-fg uppercase tracking-wider font-bold">
        {label}
      </div>
      <div
        className={`text-stat font-bold tracking-tight mt-1 tnum ${tone ?? ""}`}
      >
        {value}
      </div>
      {sub && <div className="text-xs text-muted-dim mt-0.5">{sub}</div>}
    </div>
  );
}
