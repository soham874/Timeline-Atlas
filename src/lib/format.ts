const regionNames = (() => {
  try {
    return new Intl.DisplayNames(undefined, { type: 'region' });
  } catch {
    return null;
  }
})();

export function countryName(code: string): string {
  if (!code) return '';
  try {
    return regionNames?.of(code) ?? code;
  } catch {
    return code;
  }
}

export function flag(code: string): string {
  if (!/^[A-Z]{2}$/.test(code)) return '';
  return String.fromCodePoint(...[...code].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

const nf0 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function formatNumber(n: number): string {
  return nf0.format(n);
}

export function formatDistance(m: number): string {
  if (m < 1000) return `${nf0.format(m)} m`;
  if (m < 100_000) return `${nf1.format(m / 1000)} km`;
  return `${nf0.format(m / 1000)} km`;
}

export function formatDuration(hours: number): string {
  if (hours < 1 / 60) return '< 1 min';
  if (hours < 1) return `${Math.round(hours * 60)} min`;
  if (hours < 48) return `${nf1.format(hours)} h`;
  return `${nf1.format(hours / 24)} days`;
}

const dateFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
const dateTimeFmt = new Intl.DateTimeFormat(undefined, {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
});
const monthFmt = new Intl.DateTimeFormat(undefined, { year: 'numeric', month: 'short' });

export const formatDate = (t: number) => dateFmt.format(t);
export const formatDateTime = (t: number) => dateTimeFmt.format(t);
export const formatMonth = (t: number) => monthFmt.format(t);

/** Local day number -> epoch ms of local midnight. */
export function dayToMs(day: number): number {
  const approx = day * 86400000;
  return approx + new Date(approx).getTimezoneOffset() * 60000;
}

export function msToDay(t: number): number {
  return Math.floor((t - new Date(t).getTimezoneOffset() * 60000) / 86400000);
}

/** Local day number -> "YYYY-MM-DD" for <input type="date">. */
export function dayToInput(day: number): string {
  const d = new Date(dayToMs(day));
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

export function inputToDay(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (!m) return null;
  return msToDay(new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime());
}
