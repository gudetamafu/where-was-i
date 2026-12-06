import { Notice, normalizePath, type Plugin } from 'obsidian';
import { SAVE_DELAY_MS, SETTINGS_SAVE_DELAY_MS, logError } from './constants';
import { countOpenParked } from './core/parked';
import { isInside, rulesFrom, type Rules } from './core/projects';
import { MIRROR_NAME, PARKED_NAME, isPluginMirror, linkTarget, parseMirror, renderMirror } from './core/render';
import { DEFAULT_SETTINGS, cleanFolder, sanitizeSettings, type Settings } from './core/settings';
import {
	recentProjects,
	sanitizeState,
	stateFromMirror,
	type MirrorProject,
	type ProjectSummary,
	type State,
} from './core/state';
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
	/** The folder the plugin's files are in. The folder setting can differ until settings close. */
	appliedFolder: string;
	tipDismissed: boolean;
}

export interface FolderChange extends MoveResult {
	from: string;
	to: string;
	/** True when the files moved and the new folder is in use. False: they stay where they were. */
	applied: boolean;
}

/**
 * Owns the settings and state, and saves them: note opens within 30 seconds,
 * next steps and settings straight away. Saves run one at a time, in order.
 * `Where I was.md` is rewritten with each save, only when its contents change,
 * and only if it is the plugin's own note.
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
	private saving: Promise<void> = Promise.resolve();
	private parkedReads = 0;
	private warnedForeign = false;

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

	/** Tracking rules. The plugin's own folder is the one its files are in now. */
	rules(): Rules {
		return rulesFrom({ ...this.settings, folder: this.appliedFolder });
	}

	mirrorPath(): string {
		return normalizePath(`${this.appliedFolder}/${MIRROR_NAME}`);
	}

	parkedPath(): string {
		return normalizePath(`${this.appliedFolder}/${PARKED_NAME}`);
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

	/** Saves anything waiting, and waits for saves and file writes already under way. */
	async flush(): Promise<void> {
		await this.saving;
		if (this.dirty) await this.save();
		await this.files.settled();
	}

	/** Writes `data.json`, then `Where I was.md`, after any save already under way. */
	save(): Promise<void> {
		this.cancelTimer();
		this.dirty = true;
		const run = this.saving.then(() => this.writeNow());
		this.saving = run.catch(() => undefined);
		return run;
	}

	/**
	 * Brings `Where I was.md` up to date. Not created until there's something to put in it.
	 * A note at that path the plugin didn't write is left as it is, with one notice.
	 */
	async writeMirror(): Promise<void> {
		const path = this.mirrorPath();
		const projects = this.projects();
		if (projects.length === 0 && !this.files.exists(path)) return;
		const content = renderMirror(projects, (note) => this.files.link(note, path));
		const outcome = await this.files.writeOwned(path, content, isPluginMirror);
		if (outcome !== 'foreign' || this.warnedForeign) return;
		this.warnedForeign = true;
		new Notice(
			`Where Was I left ${path} as it is: it isn't a note the plugin wrote. Move or rename it, and the plugin will write its own there.`,
		);
	}

	/**
	 * With nothing saved, as after a reinstall, takes the projects back from `Where I was.md`:
	 * last notes, when, and next steps. `resolve` turns a link into a note path.
	 * Returns true if anything was restored.
	 */
	async restoreFromMirror(resolve: (link: string, sourcePath: string) => string | null): Promise<boolean> {
		if (this.state.visits.length > 0 || this.state.nextSteps.length > 0) return false;
		const path = this.mirrorPath();
		const text = await this.files.read(path);
		if (text === null || text.trim() === '' || !isPluginMirror(text)) return false;
		const projects: MirrorProject[] = [];
		for (const entry of parseMirror(text)) {
			const link = linkTarget(entry.note);
			const notePath = link ? resolve(link, path) : null;
			if (notePath) projects.push({ path: notePath, at: entry.at ?? 0, next: entry.next });
		}
		const state = stateFromMirror(projects, this.rules());
		if (state.visits.length === 0 && state.nextSteps.length === 0) return false;
		await this.update(state, 'now');
		return true;
	}

	async refreshParked(): Promise<void> {
		const read = ++this.parkedReads;
		const text = await this.files.read(this.parkedPath());
		// A newer read started while this one waited: its count is the current one.
		if (read !== this.parkedReads) return;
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

	/**
	 * Moves the plugin's files if the folder setting changed since they were placed.
	 * All or nothing: if the new folder already has either name, nothing moves,
	 * the old folder stays in use, and the setting goes back to it.
	 */
	async applyFolderChange(): Promise<FolderChange | null> {
		const from = this.appliedFolder;
		const to = this.settings.folder;
		if (from === to) return null;
		const result = await this.files.moveFiles(from, to, [PARKED_NAME, MIRROR_NAME]);
		const applied = result.blocked.length === 0 && !result.failed.includes(PARKED_NAME);
		if (applied) {
			this.appliedFolder = to;
		} else {
			this.settings = { ...this.settings, folder: from };
			this.changed();
		}
		await this.save();
		await this.refreshParked();
		return { ...result, from, to, applied };
	}

	/**
	 * Follows a rename or move, in the vault, of the plugin's folder or a folder it sits in,
	 * so the next write goes to the files where they now are. Returns true if it moved.
	 */
	followRename(oldPath: string, newPath: string): boolean {
		if (!isInside(this.appliedFolder, oldPath)) return false;
		const moved = newPath + this.appliedFolder.slice(oldPath.length);
		if (this.settings.folder === this.appliedFolder) this.settings = { ...this.settings, folder: moved };
		this.appliedFolder = moved;
		this.save().catch(logError);
		return true;
	}

	async dismissTip(): Promise<void> {
		this.tipDismissed = true;
		this.changed();
		await this.save();
	}

	private async writeNow(): Promise<void> {
		// An earlier save in the queue already wrote the latest state.
		if (!this.dirty) return;
		this.dirty = false;
		try {
			await this.plugin.saveData(this.toData());
		} catch (error) {
			// Keep it waiting: the next save, the timer or quitting tries again.
			this.dirty = true;
			this.schedule(SAVE_DELAY_MS);
			throw error;
		}
		await this.writeMirror();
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
