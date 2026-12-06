/** The notes every test starts from, and a clean world before each test. Shared by the suites. */
import { vi } from 'vitest';
import { Modal, Platform, fake } from './obsidian';

export const DAY = 24 * 60 * 60 * 1000;

export const FILES: Record<string, string> = {
	'A/Alpha note.md': '# Alpha\n\nfirst line\n\n## Section 2\n\nsecond section text\nmore text',
	'B/Beta note.md': '# Beta\n\nbody',
	'B/Beta older.md': 'older',
	'C/Gamma.md': 'gamma',
	'root note.md': 'at the top',
};

export function resetWorld(): void {
	vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
	vi.setSystemTime(new Date('2026-11-26T14:05:00Z'));
	fake.notices.length = 0;
	fake.lastMenu = null;
	Modal.open = [];
	Platform.isDesktopApp = true;
	document.body.empty();
}

