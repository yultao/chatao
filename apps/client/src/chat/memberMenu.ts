/**
 * Remove is offered for other humans and bots when the viewer may manage the room.
 * Self-removal stays hidden: the signed-in session has no supported leave from this menu.
 */
export function showRemoveMemberAction(
  canManage: boolean,
  viewerId: string | undefined,
  memberId: string,
): boolean {
  if (!canManage || !viewerId) return false;
  return memberId !== viewerId;
}
