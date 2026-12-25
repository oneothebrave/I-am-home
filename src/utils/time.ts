import { strings } from '../i18n';

export function formatClockTime(value: string | number | Date = Date.now()) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return '--:--';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

export function formatEventTime(value: string, now = Date.now()) {
  const s = strings().time;
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return s.unknown;
  const day = date.toDateString() === new Date(now).toDateString()
    ? s.today : `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
  return `${day} ${formatClockTime(date)}`;
}
