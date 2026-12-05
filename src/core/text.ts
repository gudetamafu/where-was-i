/** Collapses runs of whitespace, newlines included, to single spaces and trims the ends. */
export function cleanLine(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/** True for a plain object, which is what JSON objects load as. */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** The last part of a slash-separated path. */
export function lastSegment(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash === -1 ? path : path.slice(slash + 1);
}
