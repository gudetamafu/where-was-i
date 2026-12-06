import { MarkdownView, Modal, fake } from './fake/obsidian';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { FILES, resetWorld } from './fake/fixtures';
import { Harness, MIRROR, PARKED, VIEW, settle } from './fake/harness';

beforeEach(resetWorld);
afterEach(() => {
	vi.useRealTimers();
});

describe('saving', () => {
	it('saves note opens together within 30 seconds, not on every open', async () => {
		const h = await Harness.start(FILES);
		expect(h.app.saveCount).toBe(0);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md');
		expect(h.app.saveCount).toBe(0);
		expect(h.file(MIRROR)).toBeNull();

		await vi.advanceTimersByTimeAsync(29_000);
		expect(h.app.saveCount).toBe(0);
		await vi.advanceTimersByTimeAsync(1_000);
		expect(h.app.saveCount).toBe(1);
		expect(h.file(MIRROR)).toContain('## B');
	});

	it('saves straight away when the app quits or goes to the background', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.app.workspace.quit();
		expect(h.app.saveCount).toBe(1);

		await h.open('B/Beta note.md');
		Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
		document.dispatchEvent(new Event('visibilitychange'));
		await settle();
		Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
		expect(h.app.saveCount).toBe(2);
		expect(h.data()?.state.visits[0]?.path).toBe('B/Beta note.md');
	});

	it('rewrites Where I was.md only when what it says changes', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await vi.advanceTimersByTimeAsync(30_000);
		let writes = 0;
		h.app.vault.on('modify', (file: { path: string }) => {
			if (file.path === MIRROR) writes += 1;
		});
		const view = h.app.workspace.activeLeaf!.view as MarkdownView;
		view.editor.setCursor({ line: 3, ch: 0 });
		await vi.advanceTimersByTimeAsync(40_000);
		expect(h.app.saveCount).toBe(2);
		expect(writes).toBe(0);
	});
});

describe('picking up', () => {
	it('returns to the line you were on', async () => {
		const h = await Harness.start(FILES);
		const view = await h.open('A/Alpha note.md');
		view.editor.setCursor({ line: 6, ch: 0 });
		await vi.advanceTimersByTimeAsync(5_000);
		await h.closeTab('A/Alpha note.md');

		const after = await h.restart();
		await after.click(after.q('.wwi-pickup'));
		const opened = after.app.workspace.activeLeaf!.view as MarkdownView;
		expect(opened.file.path).toBe('A/Alpha note.md');
		expect(opened.editor.getCursor()).toEqual({ line: 6, ch: 'second section text'.length });
		expect(opened.editor.scrolledTo).toEqual({ line: 6, center: true });
		expect(opened.editor.focused).toBe(true);
		// The note took the panel's tab rather than adding one.
		expect(after.panelLeaf()).toBeUndefined();
	});

	it('leaves the cursor alone when Return to your line is off', async () => {
		const h = await Harness.start(FILES);
		const view = await h.open('A/Alpha note.md');
		view.editor.setCursor({ line: 6, ch: 0 });
		await vi.advanceTimersByTimeAsync(5_000);
		await h.setSetting('returnToLine', false);
		await h.closeTab('A/Alpha note.md');
		await h.plugin.openPanel();
		await settle();
		await h.click(h.q('.wwi-pickup'));
		const opened = h.app.workspace.activeLeaf!.view as MarkdownView;
		expect(opened.editor.getCursor()).toEqual({ line: 0, ch: 0 });
	});

	it('Ctrl-click opens a new tab and keeps the panel', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.closeTab('A/Alpha note.md');
		await h.plugin.openPanel();
		await settle();
		await h.click(h.q('.wwi-pickup'), { ctrlKey: true });
		expect(h.activePath()).toBe('A/Alpha note.md');
		expect(h.panelLeaf()).toBeDefined();
	});

	it('opens another recent project from its row', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md');
		await h.plugin.openPanel();
		await settle();
		await h.click(h.q('.wwi-row'));
		expect(h.activePath()).toBe('A/Alpha note.md');
	});

	it('falls back to the project note before, if the last one is gone', async () => {
		const h = await Harness.start(FILES);
		await h.open('B/Beta older.md');
		await h.open('B/Beta note.md');
		await h.plugin.actions.pickUp();
		await settle();
		expect(h.activePath()).toBe('B/Beta note.md');

		// Gone without a delete event, as if removed outside Obsidian.
		const app = h.app;
		const real = app.vault.getFileByPath.bind(app.vault);
		vi.spyOn(app.vault, 'getFileByPath').mockImplementation((path: string) =>
			path === 'B/Beta note.md' ? null : real(path),
		);
		await h.closeTab('B/Beta note.md');
		await h.plugin.actions.pickUp();
		await settle();
		expect(h.activePath()).toBe('B/Beta older.md');
	});

	it('says there is nothing to pick up yet', async () => {
		const h = await Harness.start(FILES);
		await h.command('pick-up');
		expect(fake.notices.at(-1)).toMatch(/^Nothing to pick up yet/);
	});
});

describe('what counts as a project', () => {
	it('uses subfolders of a folder that holds projects', async () => {
		const h = await Harness.start({ ...FILES, 'Projects/DLBBS/Articles/draft.md': 'draft', 'Projects/inbox.md': 'x' });
		await h.setSetting('projectFolders', 'Projects');
		await h.open('Projects/inbox.md');
		await h.open('Projects/DLBBS/Articles/draft.md');
		await h.plugin.openPanel();
		await settle();
		expect(h.listing()).toEqual([
			['DLBBS', 'draft'],
			['Projects', 'inbox'],
		]);
	});

	it('ignores skipped folders, its own folder and notes in neither project', async () => {
		const h = await Harness.start({ ...FILES, 'Templates/daily.md': 't' });
		await h.setSetting('skipFolders', 'Templates');
		await h.open('Templates/daily.md');
		await h.open('root note.md');
		await h.command('park-thought');
		await h.typeInModal('x');
		await h.open(PARKED);
		await h.plugin.openPanel();
		await settle();
		expect(h.listing()).toEqual([['Vault root', 'root note']]);
	});

	it('drops notes deleted while the plugin was off', async () => {
		const at = Date.now() - 1000;
		const h = await Harness.start(FILES, {
			data: {
				state: {
					visits: [
						{ path: 'Gone/missing.md', at },
						{ path: 'C/Gamma.md', at: at - 1 },
					],
					nextSteps: [],
				},
			},
		});
		expect(h.listing()).toEqual([['C', 'Gamma']]);
	});
});

describe('the panel', () => {
	it('starts with a first-run message and a tip that stays dismissed', async () => {
		const h = await Harness.start(FILES);
		expect(h.text('.wwi-empty-text')).toBe('Open any note and this will remember where you were.');
		expect(h.has('.wwi-tip')).toBe(true);
		await h.click(h.q('.wwi-tip-dismiss'));
		expect(h.has('.wwi-tip')).toBe(false);
		const after = await h.restart();
		expect(after.has('.wwi-tip')).toBe(false);
	});

	it('opens once when the user turns the plugin on, and not when it reloads mid-session', async () => {
		const h = await Harness.start(FILES, { userEnable: true });
		expect(h.app.workspace.getLeavesOfType(VIEW)).toHaveLength(1);
		h.panelLeaf()!.detach();
		await h.open('A/Alpha note.md');

		vi.setSystemTime(Date.now() + 60_000);
		await h.reload();
		expect(h.app.workspace.getLeavesOfType(VIEW)).toHaveLength(0);
		// Mid-session there is no restored note, so opening the note at once still counts.
		await h.open('A/Alpha note.md');
		expect(h.plugin.store.state.visits[0]).toMatchObject({ path: 'A/Alpha note.md', at: Date.now() });
	});

	it('reuses an empty New tab instead of adding one', async () => {
		const h = await Harness.start(FILES, { userEnable: true });
		h.panelLeaf()!.detach();
		const empty = h.app.workspace.createLeaf('main');
		await h.plugin.openPanel();
		await settle();
		expect(h.panelLeaf()).toBe(empty);
	});

	it('stays in the sidebar if you put it there, and opens notes in the main area', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		h.panelLeaf()?.detach();
		await h.closeTab('A/Alpha note.md');
		await h.app.workspace.createLeaf('right').setViewState({ type: VIEW });
		const after = await h.restart();
		expect(after.panelLeaf()!.area).toBe('right');
		expect(after.app.workspace.getLeavesOfType(VIEW)).toHaveLength(1);
		await after.click(after.q('.wwi-pickup'));
		expect(after.activePath()).toBe('A/Alpha note.md');
		expect(after.app.workspace.activeLeaf!.area).toBe('main');
		expect(after.panelLeaf()).toBeDefined();
	});

	it('shows the next step and lets you set it from the card', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.plugin.openPanel();
		await settle();
		expect(h.text('.wwi-next')).toBe('Add a next step');
		await h.click(h.q('.wwi-next'));
		expect(h.modal().titleEl.textContent).toBe('Next step for A?');
		await h.typeInModal('outline part 3');
		expect(h.text('.wwi-next')).toBe('Next: outline part 3');
	});

	it('right-click can remove a project from the list without touching its notes', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md');
		await h.plugin.openPanel();
		await settle();
		const before = h.app.vault.snapshot();
		h.q('.wwi-row').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true }));
		expect(fake.lastMenu!.items.map((item) => item.title)).toEqual([
			'Open in new tab',
			'Set next step',
			'Remove from the list',
		]);
		fake.lastMenu!.item('Remove from the list').callback();
		await settle();
		expect(h.listing()).toEqual([['B', 'Beta note']]);
		for (const [path, text] of Object.entries(before)) {
			if (!path.startsWith('Where Was I/')) expect(h.file(path)).toBe(text);
		}
	});

	it('shows Obsidian page previews for its notes', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.plugin.openPanel();
		await settle();
		const seen: unknown[] = [];
		h.app.workspace.on('hover-link', (info: { linktext: string; source: string }) => seen.push(info.linktext));
		h.q('.wwi-note').dispatchEvent(new MouseEvent('mouseover', { bubbles: true }));
		expect(seen).toEqual(['A/Alpha note.md']);
		expect(h.app.registered.hoverSources.get(VIEW)).toEqual({ display: 'Where Was I', defaultMod: true });
	});

	it('keeps its times fresh while it stays open', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md', true);
		await h.plugin.openPanel();
		await settle();
		expect(h.text('.wwi-ago')).toBe('just now');
		h.q('.wwi-pickup').focus();
		await vi.advanceTimersByTimeAsync(5 * 60_000);
		expect(h.text('.wwi-ago')).toBe('5 minutes ago');
		expect(document.activeElement).toBe(h.q('.wwi-pickup'));
	});

	it('puts keyboard focus on Pick up when it opens, so Enter gets you back in', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.closeTab('A/Alpha note.md');
		const after = await h.restart();
		expect(document.activeElement).toBe(after.q('.wwi-pickup'));
	});
});

describe('settings', () => {
	it('moves its two files when the folder changes and settings close', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.command('park-thought');
		await h.typeInModal('a thought');
		await vi.advanceTimersByTimeAsync(30_000);
		const parked = h.file(PARKED);

		await h.setSetting('folder', 'Meta/Where');
		// The settings save comes a second later, before settings close: it writes nothing in the new folder.
		await vi.advanceTimersByTimeAsync(1_000);
		expect(h.file('Meta/Where/Where I was.md')).toBeNull();
		expect(h.file(PARKED)).toBe(parked);
		h.settingsTab().hide();
		await settle();
		expect(h.file(PARKED)).toBeNull();
		expect(h.file(MIRROR)).toBeNull();
		expect(h.file('Meta/Where/Parked.md')).toBe(parked);
		expect(h.file('Meta/Where/Where I was.md')).toContain('## A');
		expect(fake.notices.at(-1)).toBe('Moved Parked.md and Where I was.md to Meta/Where.');

		await h.plugin.openPanel();
		await settle();
		expect(h.text('.wwi-parked')).toBe('1 parked');
	});

	it('describes every setting for Obsidian to show and search', async () => {
		const h = await Harness.start(FILES);
		const definitions = h.settingsTab().getSettingDefinitions() as Array<{ name: string; control: { key: string } }>;
		expect(definitions.map((d) => d.control.key)).toEqual([
			'openOnStartup',
			'returnToLine',
			'projectsShown',
			'projectFolders',
			'skipFolders',
			'folder',
		]);
		const folder = definitions.at(-1) as unknown as { control: { validate: (v: string) => string | undefined } };
		expect(folder.control.validate('.hidden')).toMatch(/dot/);
		expect(folder.control.validate('Fine')).toBeUndefined();
		expect(h.settingsTab().getControlValue('projectsShown')).toBe(5);
	});

	it('shows as many projects as asked', async () => {
		const h = await Harness.start(FILES);
		for (const path of ['A/Alpha note.md', 'B/Beta note.md', 'C/Gamma.md', 'root note.md']) await h.open(path);
		await h.setSetting('projectsShown', 2);
		await h.plugin.openPanel();
		await settle();
		expect(h.listing()).toHaveLength(2);
	});
});

describe('the command line', () => {
	it('prints where you were, as text or JSON, and takes a next step and a parked thought', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.open('B/Beta note.md');
		const cli = h.app.registered.cli;
		expect([...cli.keys()]).toEqual(['where-was-i', 'where-was-i:next', 'where-was-i:park']);

		expect(await cli.get('where-was-i:next')!.handler({ text: 'review the intro', project: 'a' })).toBe(
			'Next step saved for A.',
		);
		expect(await cli.get('where-was-i:park')!.handler({ text: 'from the terminal' })).toBe('Parked.');
		expect(h.file(PARKED)).toContain('· from the terminal');

		expect(await cli.get('where-was-i')!.handler({})).toBe(
			[
				'B: Beta note (just now)',
				'  Next step: none yet',
				'  Note: B/Beta note.md',
				'A: Alpha note (just now)',
				'  Next step: review the intro',
				'  Note: A/Alpha note.md',
				'Parked: 1 open',
			].join('\n'),
		);
		const json = JSON.parse(String(await cli.get('where-was-i')!.handler({ format: 'json' }))) as { projects: unknown[] };
		expect(json.projects[1]).toMatchObject({ project: 'A', note: 'A/Alpha note.md', nextStep: 'review the intro' });

		expect(await cli.get('where-was-i:next')!.handler({ text: 'x', project: 'Nope' })).toBe(
			'No recent project called Nope. Nothing was changed.',
		);
		expect(await cli.get('where-was-i:park')!.handler({ text: 'true' })).toMatch(/^Nothing to park/);
	});
});

describe('one-line boxes', () => {
	it('opens pre-filled and selected, with nothing saved until Enter', async () => {
		const h = await Harness.start(FILES);
		await h.open('A/Alpha note.md');
		await h.command('set-next-step');
		const input = h.modalInput();
		expect(document.activeElement).toBe(input);
		expect(h.modal().contentEl.textContent).toContain('Enter to save · Esc to cancel');
		input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
		await settle();
		expect(Modal.open).toHaveLength(0);
		expect(h.data()).toBeUndefined();
	});
});

describe('living inside Obsidian', () => {
	it("doesn't replace Obsidian's own view and modal steps", async () => {
		const { ResumeView } = await import('../src/ui/resume-view');
		const { LineModal } = await import('../src/ui/line-modal');
		// Obsidian runs these itself. A plugin class that defines one replaces Obsidian's,
		// which is how the first build left the panel blank.
		const internal = ['open', 'close', 'load', 'unload', 'render', 'setState', 'getState'];
		const own = (cls: { prototype: object }) => Object.getOwnPropertyNames(cls.prototype);
		expect(own(ResumeView).filter((name) => internal.includes(name))).toEqual([]);
		expect(own(LineModal).filter((name) => internal.includes(name))).toEqual([]);
	});
});
