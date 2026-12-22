export interface DurationOption {
  value: string;
  label: string;
}

export function durationChoice(
  value: string | undefined,
  options: readonly DurationOption[],
): { value: string; options: readonly DurationOption[] } {
  if (!value || value === "0" || value === "0s") return { value: "0", options };
  if (options.some((o) => o.value === value)) return { value, options };
  const label = value.replace(/(\D)0s$/, "$1").replace(/(\D)0m$/, "$1");
  return { value, options: [...options, { value, label }] };
}
