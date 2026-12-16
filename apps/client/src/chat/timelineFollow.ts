/** How close to the bottom (px) still counts as following the stream. */
export const TIMELINE_FOLLOW_SLACK_PX = 48;

export function timelineDistanceFromBottom(el: {
  scrollHeight: number;
  scrollTop: number;
  clientHeight: number;
}): number {
  return el.scrollHeight - el.scrollTop - el.clientHeight;
}

/** Follow new stream text only when the reader is already at the bottom. */
export function shouldFollowTimeline(
  distanceFromBottomPx: number,
  slackPx = TIMELINE_FOLLOW_SLACK_PX,
): boolean {
  return distanceFromBottomPx <= slackPx;
}
