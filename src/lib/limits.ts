export const MAX_TRACK_SECONDS = 12 * 60;

export function tooLong(seconds: number): boolean {
  return Number.isFinite(seconds) && seconds > MAX_TRACK_SECONDS;
}

export function tooLongMessage(): string {
  return 'that piece is too long — the limit is 12 minutes';
}
