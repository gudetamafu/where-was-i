/**
 * The spec's "Done when" checks T1 to T7, run against the API stand-in with the plugin just
 * enabled and nothing configured. T8 is `npm run lint`.
 */
import { Modal, fake } from './fake/obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Harness, MIRROR, PARKED, settle } from './fake/harness';

const DAY = 24 * 60 * 60 * 1000;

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
	document.body.empty();
}

beforeEach(resetWorld);
afterEach(() => {
	vi.useRealTimers();
});

describe('Done when (spec v0.1)', () => {
	it('T1: after a restart the panel opens by itself with B on top, and the button opens it', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(60_000);
		await h.open('B/Beta note.md');

		vi.setSystemTime(Date.now() + 3 * DAY);
		const after = await h.restart();

		expect(after.panelLeaf()).toBeDefined();
		expect(after.app.workspace.activeLeaf).toBe(after.panelLeaf());
		expect(after.listing()).toEqual([
			['B', 'Beta note'],
			['A', 'Alpha note'],
		]);
		// Restoring the last session's tabs didn't count as a visit.
		expect(after.text('.wwi-ago')).toBe('3 days ago');

		await after.click(after.q('.wwi-pickup'));
		expect(after.activePath()).toBe('B/Beta note.md');
	});

	it('T1, late report: Obsidian reporting the restored note just after startup still reads "3 days ago"', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md', true);
		vi.setSystemTime(Date.now() + 3 * DAY);
		const after = await h.restart();
		const restored = after.app.vault.getFileByPath('B/Beta note.md');
		after.app.workspace.trigger('file-open', restored);
		await settle();
		expect(after.text('.wwi-ago')).toBe('3 days ago');
		// Later reports are real visits again.
		await vi.advanceTimersByTimeAsync(3_000);
		after.app.workspace.trigger('file-open', restored);
		await settle();
		expect(after.text('.wwi-ago')).toBe('just now');
	});

	it('T2: Next step shows at once in the panel and Where I was.md; Esc saves nothing', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');

		await h.command('set-next-step');
		expect(h.modal().titleEl.textContent).toBe('Next step for A?');
		await h.typeInModal('fix section 2');
		expect(h.file(MIRROR)).toContain('## A\n\n- Last note: [[Alpha note]]');
		expect(h.file(MIRROR)).toContain('- Next step: fix section 2');
		await h.plugin.openPanel();
		await settle();
		expect(h.text('.wwi-next-text')).toBe('fix section 2');

		await h.command('set-next-step');
		expect(h.modalInput().value).toBe('fix section 2');
		await h.typeInModal('something else', 'Escape');
		expect(Modal.open).toHaveLength(0);
		expect(h.file(MIRROR)).toContain('- Next step: fix section 2');
		expect(h.file(MIRROR)).not.toContain('something else');
		expect(h.text('.wwi-next-text')).toBe('fix section 2');

		await h.command('set-next-step');
		await h.typeInModal('');
		expect(h.file(MIRROR)).toContain('- Next step: none yet');
		expect(h.text('.wwi-next')).toBe('Add a next step');
	});

	it('T3: Park adds one line with the time, the text and a working link back; the note and cursor stay put', async () => {
		const h = await Harness.start(FILES);
		const view = await h.open('A/Alpha note.md');
		view.editor.setCursor({ line: 6, ch: 3 });
		const leafBefore = h.app.workspace.activeLeaf;

		await h.command('park-thought');
		expect(h.modal().titleEl.textContent).toBe('Park a thought');
		await h.typeInModal('idea for article 3');

		const lines = h.file(PARKED)!.trimEnd().split('\n');
		expect(lines.at(-1)).toBe('- [ ] 2026-11-26 14:05 · idea for article 3 · [[Alpha note#Section 2]]');
		expect(h.app.metadataCache.getFirstLinkpathDest('Alpha note#Section 2')?.path).toBe('A/Alpha note.md');
		expect(h.app.workspace.activeLeaf).toBe(leafBefore);
		expect(view.editor.getCursor()).toEqual({ line: 6, ch: 3 });
		expect(fake.notices).toContain('Parked');

		await h.command('park-thought');
		await h.typeInModal('second thought');
		expect(h.file(PARKED)!.trimEnd().split('\n')).toHaveLength(lines.length + 1);

		await h.command('park-thought');
		await h.typeInModal('   ');
		expect(h.file(PARKED)!.trimEnd().split('\n')).toHaveLength(lines.length + 1);
	});

	it('T4: ticking a line in Parked.md drops the panel count by one', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		for (const thought of ['one', 'two']) {
			await h.command('park-thought');
			await h.typeInModal(thought);
		}
		await h.plugin.openPanel();
		await settle();
		expect(h.text('.wwi-parked')).toBe('2 parked');

		const file = h.app.vault.getFileByPath(PARKED)!;
		await h.app.vault.modify(file, h.file(PARKED)!.replace('- [ ] ', '- [x] '));
		await settle();
		expect(h.text('.wwi-parked')).toBe('1 parked');
	});

	it('T5: a renamed note shows its new name and a deleted one drops out', async () => {
		const h = await Harness.start(FILES);
		for (const path of ['A/Alpha note.md', 'B/Beta older.md', 'B/Beta note.md', 'C/Gamma.md']) await h.open(path);
		await h.plugin.openPanel();
		await settle();

		await h.app.fileManager.renameFile(h.app.vault.getFileByPath('A/Alpha note.md')!, 'A/Alpha renamed.md');
		await h.app.vault.delete(h.app.vault.getFileByPath('B/Beta note.md')!);
		await settle();
		expect(h.listing()).toEqual([
			['C', 'Gamma'],
			['B', 'Beta older'],
			['A', 'Alpha renamed'],
		]);

		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.file(MIRROR)).toContain('[[Alpha renamed]]');
		expect(h.file(MIRROR)).not.toContain('Alpha note');
		expect(h.file(MIRROR)).not.toContain('Beta note');
	});

	it('T6: with Open on startup off, no panel opens after a restart, and the ribbon icon still opens it', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.setSetting('openOnStartup', false);

		const after = await h.restart();
		expect(after.panelLeaf()).toBeUndefined();

		after.app.registered.ribbon[0]!.callback(new MouseEvent('click'));
		await settle();
		expect(after.panelLeaf()).toBeDefined();
		expect(after.text('.wwi-note')).toBe('Alpha note');
	});

	it('T7: after uninstalling, both files remain and read fine, and no note outside its folder changed', async () => {
		const h = await Harness.start(FILES);
		const before = h.app.vault.snapshot();
		await h.open('A/Alpha note.md');
		await h.command('park-thought');
		await h.typeInModal('keep this');
		await h.command('set-next-step');
		await h.typeInModal('write the intro');
		await h.open('B/Beta note.md');
		await vi.advanceTimersByTimeAsync(30_000);

		h.plugin.unload();
		await settle();

		const after = h.app.vault.snapshot();
		for (const [path, content] of Object.entries(before)) expect(after[path]).toBe(content);
		expect(Object.keys(after).filter((path) => !(path in before)).sort()).toEqual([PARKED, MIRROR]);
		expect(after[MIRROR]).toMatch(/^\*Written by the Where Was I plugin/);
		expect(after[MIRROR]).toContain('- Next step: write the intro');
		expect(after[PARKED]).toContain('· keep this · [[Alpha note]]');
		expect(h.app.workspace.listenerCount('file-open')).toBe(0);
		expect(h.app.vault.listenerCount('rename')).toBe(0);
		expect(vi.getTimerCount()).toBe(0);
	});
});
