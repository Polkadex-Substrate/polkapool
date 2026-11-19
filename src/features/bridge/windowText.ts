// How a delivery window reads, in one place for the move card, the Move review sheet and Help.
// Whole hours read as hours, otherwise whole minutes, otherwise seconds.
import { t } from '../../copy/en.ts';

export function windowText(seconds: number): string {
  if (seconds % 3600 === 0) return t(seconds === 3600 ? 'move.windowHour' : 'move.expiryValue', { hours: String(seconds / 3600) });
  if (seconds % 60 === 0) return t(seconds === 60 ? 'move.windowMinute' : 'move.windowMinutes', { minutes: String(seconds / 60) });
  return t(seconds === 1 ? 'move.windowSecond' : 'move.windowSeconds', { seconds: String(seconds) });
}
