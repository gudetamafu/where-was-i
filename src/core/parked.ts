import { PARKED_FIRST_LINE } from './render';
import { cleanLine } from './text';
import { stamp } from './time';

/** One parked thought: `- [ ] 2026-11-26 14:05 · idea for article 3 · [[Procedural Problem draft]]`. */
export function parkedLine(at: number, text: string, link?: string): string {
	const parts = [stamp(at), cleanLine(text)];
	if (link) parts.push(link);
	return `- [ ] ${parts.join(' · ')}`;
}

/** A new `Parked.md` holding its first thought. */
export function newParkedFile(line: string): string {
	return `${PARKED_FIRST_LINE}\n\n${line}\n`;
}

/** Adds a line to the end of the file, leaving everything already there as it is. */
export function appendParked(existing: string, line: string): string {
	if (existing.length === 0) return `${line}\n`;
	return `${existing.endsWith('\n') ? existing : `${existing}\n`}${line}\n`;
}

/** Counts unticked tasks: `- [ ] ...`, also with `*`, `+` or a number as the marker. */
export function countOpenParked(text: string): number {
	let count = 0;
	for (const line of text.split(/\r?\n/)) {
		if (/^\s*(?:[-*+]|\d+[.)])\s+\[ \](?:\s|$)/.test(line)) count += 1;
	}
	return count;
}
