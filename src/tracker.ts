import {
	MarkdownView,
	type App,
	type Editor,
	type MarkdownFileInfo,
	type Plugin,
	type TAbstractFile,
	type TFile,
} from 'obsidian';
import { EDIT_THROTTLE_MS, LINE_POLL_MS, STARTUP_GRACE_MS, logError } from './constants';
import { isInside, isTracked } from './core/projects';
import { recordVisit, removePath, renamePath, setLine } from './core/state';
import type { Store } from './store';

/**
 * Notices where you are: notes you open or type in, the line you're on,
 * and renames and deletes, so the list never points at a note that isn't there.
 */
export class Tracker {
	private lastEdit = { path: '', at: 0 };
	private restored: string | null = null;
	private startedAt = 0;

	constructor(
		private readonly app: App,
		private readonly store: Store,
	) {}

	/**
	 * Starts listening. Called once the workspace is ready. When Obsidian is starting up,
	 * the note it restores from the last session doesn't count as a visit.
	 */
	start(plugin: Plugin, startingUp: boolean): void {
		const { workspace, vault } = this.app;
		this.restored = startingUp ? (workspace.getActiveFile()?.path ?? null) : null;
		this.startedAt = Date.now();
		plugin.registerEvent(workspace.on('file-open', (file) => this.opened(file)));
		plugin.registerEvent(workspace.on('editor-change', (editor, info) => this.edited(editor, info)));
		plugin.registerEvent(vault.on('rename', (file, oldPath) => this.renamed(file, oldPath)));
		plugin.registerEvent(vault.on('delete', (file) => this.deleted(file)));
		plugin.registerEvent(vault.on('modify', (file) => this.ownFileChanged(file.path)));
		plugin.registerEvent(vault.on('create', (file) => this.ownFileChanged(file.path)));
		plugin.registerInterval(window.setInterval(() => this.noteLine(), LINE_POLL_MS));
	}

	private opened(file: TFile | null): void {
		const rules = this.store.rules();
		if (!file || !isTracked(file.path, rules)) return;
		// Obsidian may report the note it restored from the last session just after startup.
		// That isn't a visit: counting it would make every restart read "just now".
		const restored = this.restored;
		this.restored = null;
		if (file.path === restored && Date.now() - this.startedAt < STARTUP_GRACE_MS) return;
		this.store.update(recordVisit(this.store.state, file.path, Date.now(), rules)).catch(logError);
	}

	private edited(editor: Editor, info: MarkdownView | MarkdownFileInfo): void {
		const file = info.file;
		const rules = this.store.rules();
		if (!file || !isTracked(file.path, rules)) return;
		const now = Date.now();
		if (this.lastEdit.path === file.path && now - this.lastEdit.at < EDIT_THROTTLE_MS) return;
		this.lastEdit = { path: file.path, at: now };
		const line = editor.getCursor().line;
		this.store.update(recordVisit(this.store.state, file.path, now, rules, line)).catch(logError);
	}

	/** Notes the cursor line of the open note. Memory only until the next save. Also run before quitting. */
	noteLine(): void {
		if (!this.store.settings.returnToLine) return;
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file;
		if (!view || !file || view.getMode() !== 'source') return;
		this.store.updateQuietly(setLine(this.store.state, file.path, view.editor.getCursor().line));
	}

	private renamed(file: TAbstractFile, oldPath: string): void {
		this.store.followRename(oldPath, file.path);
		this.store.update(renamePath(this.store.state, oldPath, file.path)).catch(logError);
		if (this.holdsParked(oldPath) || this.holdsParked(file.path)) this.store.refreshParked().catch(logError);
	}

	private deleted(file: TAbstractFile): void {
		this.store.update(removePath(this.store.state, file.path)).catch(logError);
		if (this.holdsParked(file.path)) this.store.refreshParked().catch(logError);
	}

	private ownFileChanged(path: string): void {
		if (path === this.store.parkedPath()) this.store.refreshParked().catch(logError);
	}

	/** True for the parked list itself or a folder it sits in. */
	private holdsParked(path: string): boolean {
		return isInside(this.store.parkedPath(), path);
	}
}
