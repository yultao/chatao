/** Cast node:sqlite row results to a typed record. */
export function rows<T>(result: unknown): T[] {
  return result as T[];
}

export function row<T>(result: unknown): T | undefined {
  return (result as T | undefined) ?? undefined;
}
