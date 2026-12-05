const MINUTE = 60;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function pad(value: number): string {
	return String(value).padStart(2, '0');
}

/** Local date and time as `2026-11-26 14:05`. */
export function stamp(ms: number): string {
	const d = new Date(ms);
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** How long ago, in plain words: `just now`, `5 minutes ago`, `yesterday`, `3 days ago`. */
export function ago(now: number, then: number): string {
	const seconds = Math.max(0, Math.floor((now - then) / 1000));
	if (seconds < MINUTE) return 'just now';
	if (seconds < HOUR) return plural(Math.floor(seconds / MINUTE), 'minute');
	if (seconds < DAY) return plural(Math.floor(seconds / HOUR), 'hour');
	const days = Math.floor(seconds / DAY);
	if (days === 1) return 'yesterday';
	if (days < 7) return `${days} days ago`;
	if (days < 30) return plural(Math.floor(days / 7), 'week');
	if (days < 365) return plural(Math.floor(days / 30), 'month');
	return plural(Math.floor(days / 365), 'year');
}

function plural(count: number, unit: string): string {
	return `${count} ${unit}${count === 1 ? '' : 's'} ago`;
}
