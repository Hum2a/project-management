export const PULL_THRESHOLD = 72;
export const PULL_MAX = 96;

export function pullOffset(deltaY: number, scrollTop: number): number {
  if (scrollTop > 0 || deltaY <= 0) return 0;
  return Math.min(PULL_MAX, deltaY * 0.5);
}

export function shouldRefresh(offset: number): boolean {
  return offset >= PULL_THRESHOLD;
}
