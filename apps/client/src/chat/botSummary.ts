/** Short label for bot list/card rows — never the full duty text. */
export function summarizeBotDuty(input: {
  role?: string | null;
  description?: string | null;
  maxLen?: number;
}): string | null {
  const maxLen = input.maxLen ?? 48;
  const role = input.role?.trim();
  const description = input.description?.trim();

  if (role) return role;

  if (!description) return null;

  // Prefer the first sentence / clause (seed duties lead with a short headline).
  const first =
    description.split(/(?<=\.)\s+|;\s+|\n/)[0]?.trim() || description;
  if (first.length <= maxLen) return first;
  return `${first.slice(0, Math.max(1, maxLen - 1))}…`;
}
