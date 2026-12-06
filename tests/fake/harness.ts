/**
 * Drives the real plugin inside the API stand-in: start Obsidian, open notes, click,
 * type into the one-line box, restart, uninstall.
 */
import { App, MarkdownView, Modal, type WorkspaceLeaf } from './obsidian';
import manifest from '../../manifest.json';
import WhereWasIPlugin from '../../src/main';
import { ResumeView } from '../../src/ui/resume-view';
import type { Settings } from '../../src/core/settings';
import type { State } from '../../src/core/state';
import type { WhereWasISettingTab } from '../../src/ui/settings-tab';

export const VIEW = 'where-was-i';
export const MIRROR = 'Where Was I/Where I was.md';
export const PARKED = 'Where Was I/Parked.md';

export interface SavedData {
	version: number;
	settings: Settings;
	state: State;
	appliedFolder: string;
	tipDismissed: boolean;
}

export interface StartOptions {
	/** The plugin's saved data.json. */
	data?: unknown;
	/** Notes open in tabs from the last session, the last one active. */
	tabs?: string[];
	/** Where the panel was in the last session, if it was open. */
	panel?: 'main' | 'right';
	/** The user turns the plugin on while Obsidian is running, instead of Obsidian starting up. */
	userEnable?: boolean;
}

/** Lets pending promise chains finish. The tests use fake timers, so nothing waits on the clock. */
export async function settle(): Promise<void> {
	for (let i = 0; i < 40; i++) await Promise.resolve();
}

export class Harness {
	plugin!: WhereWasIPlugin;

	private constructor(readonly app: App) {}

	static async start(files: Record<string, string>, options: StartOptions = {}): Promise<Harness> {
		const app = new App(files);
		if (options.data !== undefined) app.pluginData.set(VIEW, structuredClone(options.data));
		const harness = new Harness(app);
		await harness.boot(options);
		return harness;
	}

	private async boot(options: StartOptions): Promise<void> {
		const { workspace } = this.app;
		for (const path of options.tabs ?? []) {
			const leaf = workspace.createLeaf('main');
			await leaf.openFile(this.app.vault.getFileByPath(path)!, { active: true });
		}
		if (options.userEnable) workspace.finishLayout();
		this.plugin = new WhereWasIPlugin(this.app as never, manifest);
		await this.plugin.onload();
		if (options.panel) await workspace.createLeaf(options.panel).setViewState({ type: VIEW });
		if (options.userEnable) this.plugin.onUserEnable();
		else workspace.finishLayout();
		await settle();
	}

	/** Quits Obsidian and starts it again: same vault, same plugin data, same tabs. */
	async restart(options: Omit<StartOptions, 'data' | 'tabs' | 'panel'> = {}): Promise<Harness> {
		await this.app.workspace.quit();
		this.plugin.unload();
		await settle();
		const tabs = this.app.workspace.leaves
			.filter((leaf) => leaf.area === 'main' && leaf.view instanceof MarkdownView)
			.sort((a, b) => a.lastActive - b.lastActive)
			.map((leaf) => (leaf.view as MarkdownView).file.path);
		const panelLeaf = this.panelLeaf();
		const panel = panelLeaf ? (panelLeaf.area === 'main' ? 'main' : 'right') : undefined;
		return Harness.start(this.app.vault.snapshot(), { ...options, data: this.data(), tabs, panel });
	}

	/** The plugin is turned off and on again while Obsidian keeps running, as an update does. */
	async reload(): Promise<void> {
		this.plugin.unload();
		await settle();
		this.plugin = new WhereWasIPlugin(this.app as never, manifest);
		await this.plugin.onload();
		await settle();
	}

	/** The user opens a note, as a click in the file list does: in the current tab, or a new one. */
	async open(path: string, newTab = false): Promise<MarkdownView> {
		const leaf = this.app.workspace.getLeaf(newTab);
		await leaf.openFile(this.app.vault.getFileByPath(path)!, { active: true });
		await settle();
		return leaf.view as MarkdownView;
	}

	async closeTab(path: string): Promise<void> {
		const leaf = this.app.workspace.leaves.find(
			(item) => item.view instanceof MarkdownView && item.view.file.path === path,
		);
		leaf?.detach();
		await settle();
	}

	async command(id: string): Promise<void> {
		const command = this.app.registered.commands.get(id);
		if (!command?.callback) throw new Error(`No command ${id}`);
		command.callback();
		await settle();
	}

	panelLeaf(): WorkspaceLeaf | undefined {
		return this.app.workspace.getLeavesOfType(VIEW)[0];
	}

	panel(): ResumeView {
		const view = this.panelLeaf()?.view;
		if (!(view instanceof ResumeView)) throw new Error('The panel is not open');
		return view;
	}

	q(selector: string): HTMLElement {
		const el = this.panel().contentEl.querySelector(selector);
		if (!(el instanceof HTMLElement)) throw new Error(`Nothing matches ${selector}`);
		return el;
	}

	has(selector: string): boolean {
		return this.panel().contentEl.querySelector(selector) !== null;
	}

	text(selector: string): string {
		return this.q(selector).textContent ?? '';
	}

	/** [project, note] for the top card, then each other recent project. */
	listing(): string[][] {
		const top = [this.text('.wwi-project'), this.text('.wwi-note')];
		const rows = Array.from(this.panel().contentEl.querySelectorAll('.wwi-row')).map((row) => [
			row.querySelector('.wwi-row-project')?.textContent ?? '',
			row.querySelector('.wwi-row-note')?.textContent ?? '',
		]);
		return [top, ...rows];
	}

	async click(el: HTMLElement, init: MouseEventInit = {}): Promise<void> {
		el.dispatchEvent(new MouseEvent('click', { bubbles: true, ...init }));
		await settle();
	}

	modal(): Modal {
		const modal = Modal.open.at(-1);
		if (!modal) throw new Error('No box is open');
		return modal;
	}

	modalInput(): HTMLInputElement {
		const input = this.modal().contentEl.querySelector('input');
		if (!input) throw new Error('The box has no input');
		return input;
	}

	/** Types into the one-line box and presses a key. */
	async typeInModal(text: string, key: 'Enter' | 'Escape' = 'Enter'): Promise<void> {
		const input = this.modalInput();
		input.value = text;
		input.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
		await settle();
	}

	settingsTab(): WhereWasISettingTab {
		return this.app.registered.settingTabs[0] as unknown as WhereWasISettingTab;
	}

	async setSetting(key: string, value: unknown): Promise<void> {
		this.settingsTab().setControlValue(key, value);
		await settle();
	}

	file(path: string): string | null {
		return this.app.vault.text(path);
	}

	activePath(): string | null {
		const view = this.app.workspace.activeLeaf?.view;
		return view instanceof MarkdownView ? view.file.path : null;
	}

	/** The plugin's data.json as last saved, or undefined before the first save. */
	data(): SavedData | undefined {
		return structuredClone(this.app.pluginData.get(VIEW)) as SavedData | undefined;
	}
}
