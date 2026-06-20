export function computeDataCompleteness(
  evidence: { field: string; value: number | string | null }[],
  requiredFields: string[],
): number {
  const present = new Set(
    evidence
      .filter((e) => e.value !== null && e.value !== undefined)
      .map((e) => e.field),
  );
  const hit = requiredFields.filter((f) => present.has(f)).length;
  return requiredFields.length === 0 ? 1 : hit / requiredFields.length;
}
