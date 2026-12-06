/**
 * The plugin never loses or overwrites what isn't its own: notes it didn't write, a parked list
 * during a folder change, a next step during a save, a thought it couldn't park. Each test is a
 * case found in the 1.0.2 review (GPT and DeepSeek), checked here against the fix.
 */
import { MarkdownView, Modal, Platform, fake } from './fake/obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILES, resetWorld } from './fake/fixtures';
import { Harness, MIRROR, PARKED, VIEW, settle } from './fake/harness';
import { MIRROR_FIRST_LINE } from '../src/core/render';

beforeEach(resetWorld);
afterEach(() => {
	vi.useRealTimers();
});

const MINE = 'My own notes about where I was.\nNot for any plugin.\n';
const MY_LIST = '- [ ] my own task list\n';

function hold(): { promise: Promise<void>; release: () => void } {
	let release!: () => void;
	const promise = new Promise<void>((resolve) => (release = resolve));
	return { promise, release };
}

describe("notes the plugin didn't write", () => {
	it('leaves a note with its file name alone, says so once, and still opens the panel', async () => {
		const h = await Harness.start({ ...FILES, [MIRROR]: MINE });
		expect(h.panelLeaf()).toBeDefined();
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		await h.open('B/Beta note.md');
		await vi.advanceTimersByTimeAsync(30_000);

		expect(h.file(MIRROR)).toBe(MINE);
		expect(fake.notices.filter((notice) => notice.includes("isn't a note the plugin wrote"))).toHaveLength(1);
		await h.plugin.openPanel();
		await settle();
		expect(h.listing()[0]).toEqual(['B', 'Beta note']);
	});

	it('fills in an empty note with its name', async () => {
		const h = await Harness.start({ ...FILES, [MIRROR]: '' });
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.file(MIRROR)).toContain('## A');
	});

	it('checks again inside the write, so a note that changed after the check is kept', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		const file = h.app.vault.getFileByPath(MIRROR)!;
		// The check reads the plugin's note; by the time the write runs, the user's text is there.
		const read = h.app.vault.read.bind(h.app.vault);
		h.app.vault.read = async (target) => {
			const text = await read(target);
			if (target === file) await h.app.vault.modify(file, MINE);
			return text;
		};
		await h.open('B/Beta note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.file(MIRROR)).toBe(MINE);
	});
});

describe('changing the folder', () => {
	it('keeps the old folder when the new one has those names, and leaves those notes exactly as they were', async () => {
		const h = await Harness.start({
			...FILES,
			'Meta/Where/Parked.md': MY_LIST,
			'Meta/Where/Where I was.md': MINE,
		});
		await h.open('A/Alpha note.md');
		await h.command('park-thought');
		await h.typeInModal('first');

		await h.setSetting('folder', 'Meta/Where');
		await vi.advanceTimersByTimeAsync(1_000);
		h.settingsTab().hide();
		await settle();
		expect(fake.notices.at(-1)).toBe(
			"Meta/Where already has Parked.md and Where I was.md, so the plugin's notes stay in Where Was I.",
		);
		expect(h.plugin.store.settings.folder).toBe('Where Was I');

		await h.command('park-thought');
		await h.typeInModal('second');
		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.file('Meta/Where/Parked.md')).toBe(MY_LIST);
		expect(h.file('Meta/Where/Where I was.md')).toBe(MINE);
		expect(h.file(PARKED)).toContain('· first');
		expect(h.file(PARKED)).toContain('· second');
		expect(h.data()?.appliedFolder).toBe('Where Was I');
	});

	it('one name already there is enough to keep the old folder', async () => {
		const h = await Harness.start({ ...FILES, 'Meta/Where/Parked.md': MY_LIST });
		await h.open('A/Alpha note.md');
		await h.setSetting('folder', 'Meta/Where');
		h.settingsTab().hide();
		await settle();
		await h.command('park-thought');
		await h.typeInModal('mine, not yours');
		expect(h.file('Meta/Where/Parked.md')).toBe(MY_LIST);
		expect(h.file(PARKED)).toContain('· mine, not yours');
	});

	it('creates nothing while a folder name is still being typed', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.setSetting('folder', 'M');
		await vi.advanceTimersByTimeAsync(1_000);
		await h.setSetting('folder', 'Meta');
		await vi.advanceTimersByTimeAsync(1_000);
		expect(h.app.vault.getAbstractFileByPath('M')).toBeNull();
		h.settingsTab().hide();
		await settle();
		expect(h.app.vault.getAbstractFileByPath('M')).toBeNull();
		expect(h.file('Meta/Where I was.md')).toContain('## A');
	});

	it('follows its folder when the folder is renamed or moved in the vault', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.command('park-thought');
		await h.typeInModal('before the move');
		await h.app.vault.createFolder('Meta');
		await h.app.vault.rename(h.app.vault.getAbstractFileByPath('Where Was I')!, 'Meta/Where');
		await settle();

		await h.command('park-thought');
		await h.typeInModal('after the move');
		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.app.vault.getAbstractFileByPath('Where Was I')).toBeNull();
		expect(h.file('Meta/Where/Parked.md')).toContain('· after the move');
		expect(h.plugin.store.parkedOpen).toBe(2);
		expect(h.plugin.store.settings.folder).toBe('Meta/Where');
		expect(h.data()?.appliedFolder).toBe('Meta/Where');
		// Its own notes stay untracked in the new place.
		await h.open('Meta/Where/Parked.md');
		expect(h.plugin.store.state.visits.some((visit) => visit.path.startsWith('Meta/Where'))).toBe(false);
	});
});

describe('after a reinstall', () => {
	it('takes the projects and next steps back from Where I was.md', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.command('set-next-step');
		await h.typeInModal('finish the scene');
		vi.setSystemTime(Date.now() + 60 * 60_000);
		await h.open('B/Beta note.md');
		await h.app.workspace.quit();

		// Uninstalling removes data.json; the notes stay.
		const again = await Harness.start(h.app.vault.snapshot());
		expect(again.listing()).toEqual([
			['B', 'Beta note'],
			['A', 'Alpha note'],
		]);
		expect(again.plugin.store.state.nextSteps).toMatchObject([{ project: 'A', text: 'finish the scene' }]);
		expect(again.file(MIRROR)).toContain('- Next step: finish the scene');
		expect(again.data()?.state.visits).toHaveLength(2);
	});

	it("doesn't read back a note it didn't write", async () => {
		const h = await Harness.start({ ...FILES, [MIRROR]: '## Garden\n\n- Last note: [[Alpha note]]\n' });
		expect(h.plugin.store.state.visits).toEqual([]);
	});
});

describe('saving', () => {
	it('two saves finishing out of order still leave the newer next step', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		const real = h.plugin.saveData.bind(h.plugin);
		const holds: Array<ReturnType<typeof hold>> = [];
		h.plugin.saveData = async (data: unknown) => {
			const snapshot = structuredClone(data);
			const wait = hold();
			holds.push(wait);
			await wait.promise;
			await real(snapshot);
		};
		const project = h.plugin.store.projects(1)[0]!;
		const first = h.plugin.actions.setNextStep(project, 'older step');
		const second = h.plugin.actions.setNextStep(project, 'newer step');
		await settle();
		holds[1]?.release();
		holds[0]?.release();
		await settle();
		holds[1]?.release();
		await Promise.all([first, second]);
		expect(h.data()?.state.nextSteps[0]?.text).toBe('newer step');
		expect(h.file(MIRROR)).toContain('newer step');
	});

	it('a save that failed is tried again, at quit at the latest', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		const real = h.plugin.saveData.bind(h.plugin);
		let fail = true;
		h.plugin.saveData = async (data: unknown) => {
			if (fail) throw new Error('disk full');
			await real(data);
		};
		const project = h.plugin.store.projects(1)[0]!;
		await expect(h.plugin.actions.setNextStep(project, 'kept anyway')).rejects.toThrow('disk full');
		fail = false;
		await h.app.workspace.quit();
		expect(h.data()?.state.nextSteps[0]?.text).toBe('kept anyway');
	});

	it('quit waits for a save already under way', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		const real = h.plugin.saveData.bind(h.plugin);
		const wait = hold();
		h.plugin.saveData = async (data: unknown) => {
			const snapshot = structuredClone(data);
			await wait.promise;
			await real(snapshot);
		};
		void h.plugin.actions.setNextStep(h.plugin.store.projects(1)[0]!, 'in flight');
		await settle();
		let done = false;
		const quitting = h.app.workspace.quit().then(() => (done = true));
		await settle();
		expect(done).toBe(false);
		wait.release();
		await quitting;
		expect(h.data()?.state.nextSteps[0]?.text).toBe('in flight');
	});

	it('quit waits for a thought being parked', async () => {
		const h = await Harness.start({ ...FILES, [PARKED]: '' });
		await h.open('A/Alpha note.md');
		const process = h.app.vault.process.bind(h.app.vault);
		const wait = hold();
		h.app.vault.process = async (file, fn) => {
			await wait.promise;
			return process(file, fn);
		};
		void h.plugin.actions.park('almost lost', null);
		await settle();
		let done = false;
		const quitting = h.app.workspace.quit().then(() => (done = true));
		await settle();
		expect(done).toBe(false);
		wait.release();
		await quitting;
		expect(h.file(PARKED)).toContain('· almost lost');
	});

	it('saves the cursor line when Obsidian quits, without waiting for the next check', async () => {
		const h = await Harness.start(FILES);
		const view = await h.open('A/Alpha note.md');
		view.editor.setCursor({ line: 6, ch: 0 });
		await h.app.workspace.quit();
		expect(h.data()?.state.visits[0]).toMatchObject({ path: 'A/Alpha note.md', line: 6 });
	});
});

describe('parking', () => {
	it("brings the box back with the text if the thought couldn't be added", async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		const files = h.plugin.store.files;
		const append = files.appendParkedLine.bind(files);
		let fail = true;
		files.appendParkedLine = async (path, line) => {
			if (fail) throw new Error('locked');
			return append(path, line);
		};
		await h.command('park-thought');
		await h.typeInModal('do not lose me');
		expect(fake.notices.at(-1)).toMatch(/^Couldn't add that to the parked list/);
		expect(h.modalInput().value).toBe('do not lose me');

		fail = false;
		await h.typeInModal('do not lose me');
		expect(h.file(PARKED)).toContain('· do not lose me');
		expect(Modal.open).toHaveLength(0);
	});

	it("doesn't ask again when only the count refresh fails after the thought was added", async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		h.plugin.store.refreshParked = async () => {
			throw new Error('read failed');
		};
		await h.command('park-thought');
		await h.typeInModal('added once');
		expect(Modal.open).toHaveLength(0);
		expect(fake.notices.at(-1)).toBe('Parked');
		expect(h.file(PARKED)?.match(/added once/g)).toHaveLength(1);
	});

	it('an older count read never replaces a newer one', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.command('park-thought');
		await h.typeInModal('one');
		const read = h.app.vault.read.bind(h.app.vault);
		const wait = hold();
		let calls = 0;
		h.app.vault.read = async (file) => {
			calls += 1;
			const text = await read(file);
			if (calls === 1) await wait.promise;
			return text;
		};
		const older = h.plugin.store.refreshParked();
		await h.plugin.store.files.appendParkedLine(PARKED, '- [ ] two');
		await h.plugin.store.refreshParked();
		wait.release();
		await older;
		expect(h.plugin.store.parkedOpen).toBe(2);
	});
});

describe('starting and stopping', () => {
	it('turned off before the vault finishes loading, it starts nothing', async () => {
		const { App } = await import('./fake/obsidian');
		const manifest = (await import('../manifest.json')).default;
		const WhereWasIPlugin = (await import('../src/main')).default;
		const app = new App({ ...FILES });
		const plugin = new WhereWasIPlugin(app as never, manifest);
		await plugin.onload();
		plugin.unload();
		app.workspace.finishLayout();
		await settle();
		expect(app.workspace.listenerCount('file-open')).toBe(0);
		expect(app.workspace.getLeavesOfType(VIEW)).toHaveLength(0);
	});

	it('registers no command-line commands outside the desktop app', async () => {
		Platform.isDesktopApp = false;
		const h = await Harness.start(FILES);
		expect(h.app.registered.cli.size).toBe(0);
		expect(h.has('.wwi-card') || h.has('.wwi-empty')).toBe(true);
	});
});

describe('picking up', () => {
	it('puts the cursor back on the line in a tab that is already open', async () => {
		const h = await Harness.start(FILES);
		await h.open('B/Beta note.md');
		const view = await h.open('A/Alpha note.md', true);
		view.editor.setCursor({ line: 6, ch: 0 });
		await vi.advanceTimersByTimeAsync(5_000);
		view.editor.setCursor({ line: 0, ch: 0 });

		await h.command('pick-up');
		const active = h.app.workspace.activeLeaf!.view as MarkdownView;
		expect(active).toBe(view);
		expect(view.editor.getCursor()).toEqual({ line: 6, ch: 'second section text'.length });
	});

	it('in reading view, hands the line to Obsidian to scroll to once the note has rendered', async () => {
		const at = Date.parse('2026-11-26T13:00:00Z');
		const h = await Harness.start(FILES, {
			data: { version: 1, state: { visits: [{ path: 'A/Alpha note.md', at, line: 6 }], nextSteps: [] } },
		});
		h.app.workspace.newNoteMode = 'preview';
		await h.command('pick-up');
		const view = h.app.workspace.activeLeaf!.view as MarkdownView;
		expect(view.getMode()).toBe('preview');
		expect(view.ephemeralLine).toBe(6);
	});

	it('the same in reading view when the note is already open', async () => {
		const h = await Harness.start(FILES);
		await h.open('B/Beta note.md');
		const view = await h.open('A/Alpha note.md', true);
		view.editor.setCursor({ line: 6, ch: 0 });
		await vi.advanceTimersByTimeAsync(5_000);
		view.mode = 'preview';
		await h.command('pick-up');
		expect(h.app.workspace.activeLeaf!.view).toBe(view);
		expect(view.ephemeralLine).toBe(6);
	});
});

describe('the command line', () => {
	it('needs a folder when two recent projects share a name, and changes nothing until it has one', async () => {
		const h = await Harness.start({ 'Work/A/w.md': 'w', 'Personal/A/p.md': 'p' });
		await h.setSetting('projectFolders', 'Work\nPersonal');
		await h.open('Work/A/w.md');
		await h.open('Personal/A/p.md');
		const next = h.app.registered.cli.get('where-was-i:next')!.handler;

		expect(await next({ text: 'step', project: 'A' })).toBe(
			'More than one recent project is called A: Personal/A, Work/A. Give the folder instead, such as project="Personal/A". Nothing was changed.',
		);
		expect(h.plugin.store.state.nextSteps).toEqual([]);
		expect(await next({ text: 'step', project: 'Work/A' })).toBe('Next step saved for A.');
		expect(h.plugin.store.state.nextSteps).toMatchObject([{ project: 'Work/A', text: 'step' }]);
	});

	it('clears a next step only with text= and nothing after it', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		const next = h.app.registered.cli.get('where-was-i:next')!.handler;
		await next({ text: 'keep this' });
		expect(await next({ text: 'true' })).toMatch(/^Give the next step as text=/);
		expect(await next({})).toMatch(/^Give the next step as text=/);
		expect(h.plugin.store.state.nextSteps).toMatchObject([{ text: 'keep this' }]);
		expect(await next({ text: '' })).toBe('Next step cleared for A.');
		expect(h.plugin.store.state.nextSteps).toEqual([]);
	});
});

describe('marker', () => {
	it('the first line of Where I was.md is what marks it as the plugin\'s', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		expect(h.file(MIRROR)?.split('\n')[0]).toBe(MIRROR_FIRST_LINE);
	});
});
