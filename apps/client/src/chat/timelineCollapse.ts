/**
 * Hide messages before an anchor in the visible timeline.
 * The anchor stays. This does not change the stored list.
 */
export function timelineAfterCollapse<T extends { id: string }>(
  messages: readonly T[],
  anchorId: string | null,
): readonly T[] {
  if (!anchorId) return messages;
  const index = messages.findIndex((message) => message.id === anchorId);
  if (index <= 0) return messages;
  return messages.slice(index);
}
