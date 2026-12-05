import { normalizePath, type Plugin } from 'obsidian';
import { SAVE_DELAY_MS, SETTINGS_SAVE_DELAY_MS, logError } from './constants';
import { countOpenParked } from './core/parked';
import { rulesFrom, type Rules } from './core/projects';
import { MIRROR_NAME, PARKED_NAME, renderMirror } from './core/render';
import { DEFAULT_SETTINGS, cleanFolder, sanitizeSettings, type Settings } from './core/settings';
import { recentProjects, sanitizeState, type ProjectSummary, type State } from './core/state';
import { isRecord } from './core/text';
import type { MoveResult, VaultFiles } from './vault-files';

/** What the panel shows. */
export interface PanelModel {
	projects: ProjectSummary[];
	parkedOpen: number;
	showTip: boolean;
	now: number;
}

/** The shape of the plugin's `data.json`. */
interface SavedData {
	version: 1;
	settings: Settings;
	state: State;
	/** The folder the plugin's files were last moved to, so a changed folder setting can move them. */
	appliedFolder: string;
	tipDismissed: boolean;
}

export interface FolderChange extends MoveResult {
	from: string;
	to: string;
}

/**
 * Owns the settings and state, and saves them: note opens within 30 seconds,
 * next steps and settings straight away. `Where I was.md` is rewritten with each save,
 * only when its contents change.
 */
export class Store {
	settings: Settings;
	state: State;
	parkedOpen = 0;
	private tipDismissed: boolean;
	private appliedFolder: string;
	private dirty = false;
	private timer: number | null = null;
	private due = 0;

	constructor(
		private readonly plugin: Plugin,
		readonly files: VaultFiles,
		private readonly changed: () => void,
		saved: unknown,
	) {
		const data = isRecord(saved) ? saved : {};
		this.settings = sanitizeSettings(data.settings);
		this.state = sanitizeState(data.state);
		this.tipDismissed = data.tipDismissed === true;
		const applied = typeof data.appliedFolder === 'string' ? cleanFolder(data.appliedFolder) : '';
		this.appliedFolder = applied || this.settings.folder;
		plugin.register(() => this.cancelTimer());
	}

	rules(): Rules {
		return rulesFrom(this.settings);
	}

	mirrorPath(): string {
		return normalizePath(`${this.settings.folder}/${MIRROR_NAME}`);
	}

	parkedPath(): string {
		return normalizePath(`${this.settings.folder}/${PARKED_NAME}`);
	}

	projects(limit: number = this.settings.projectsShown): ProjectSummary[] {
		return recentProjects(this.state, this.rules(), limit);
	}

	model(): PanelModel {
		return { projects: this.projects(), parkedOpen: this.parkedOpen, showTip: !this.tipDismissed, now: Date.now() };
	}

	/** Replaces the state and refreshes the panel. `batch` saves within 30 seconds; `now` saves before returning. */
	async update(next: State, when: 'batch' | 'now' = 'batch'): Promise<void> {
		if (next === this.state) return;
		this.state = next;
		this.changed();
		if (when === 'now') await this.save();
		else this.schedule(SAVE_DELAY_MS);
	}

	/** Like `update`, but for changes the panel doesn't show, such as the cursor line. */
	updateQuietly(next: State): void {
		if (next === this.state) return;
		this.state = next;
		this.schedule(SAVE_DELAY_MS);
	}

	/** Saves now if anything is waiting. */
	async flush(): Promise<void> {
		if (this.dirty) await this.save();
	}

	/** Writes `data.json`, then `Where I was.md`. */
	async save(): Promise<void> {
		this.cancelTimer();
		this.dirty = false;
		await this.plugin.saveData(this.toData());
		await this.writeMirror();
	}

	/** Brings `Where I was.md` up to date. Not created until there's something to put in it. */
	async writeMirror(): Promise<void> {
		const path = this.mirrorPath();
		const projects = this.projects();
		if (projects.length === 0 && !this.files.exists(path)) return;
		await this.files.writeIfChanged(path, renderMirror(projects, (note) => this.files.link(note, path)));
	}

	async refreshParked(): Promise<void> {
		const text = await this.files.read(this.parkedPath());
		const count = text === null ? 0 : countOpenParked(text);
		if (count === this.parkedOpen) return;
		this.parkedOpen = count;
		this.changed();
	}

	getSetting(key: string): unknown {
		return isSettingKey(key) ? this.settings[key] : undefined;
	}

	/** Applies a change from the settings tab. A new folder takes effect when settings close. */
	setSetting(key: string, value: unknown): void {
		if (!isSettingKey(key)) return;
		this.settings = sanitizeSettings({ ...this.settings, [key]: value });
		this.changed();
		this.schedule(SETTINGS_SAVE_DELAY_MS);
	}

	/** Moves the plugin's files if the folder setting changed since they were last placed. */
	async applyFolderChange(): Promise<FolderChange | null> {
		const from = this.appliedFolder;
		const to = this.settings.folder;
		if (from === to) return null;
		const result = await this.files.moveFiles(from, to, [MIRROR_NAME, PARKED_NAME]);
		this.appliedFolder = to;
		await this.save();
		await this.refreshParked();
		return { ...result, from, to };
	}

	async dismissTip(): Promise<void> {
		this.tipDismissed = true;
		this.changed();
		await this.save();
	}

	private schedule(delay: number): void {
		this.dirty = true;
		const due = Date.now() + delay;
		if (this.timer !== null && this.due <= due) return;
		this.cancelTimer();
		this.due = due;
		this.timer = window.setTimeout(() => {
			this.timer = null;
			this.flush().catch(logError);
		}, delay);
	}

	private cancelTimer(): void {
		if (this.timer === null) return;
		window.clearTimeout(this.timer);
		this.timer = null;
	}

	private toData(): SavedData {
		return {
			version: 1,
			settings: this.settings,
			state: this.state,
			appliedFolder: this.appliedFolder,
			tipDismissed: this.tipDismissed,
		};
	}
}

function isSettingKey(key: string): key is keyof Settings {
	return Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, key);
}
