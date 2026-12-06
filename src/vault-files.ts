import { normalizePath, type App } from 'obsidian';
import { logError } from './constants';
import { appendParked, newParkedFile } from './core/parked';

export interface MoveResult {
	/** Names moved to the new folder. */
	moved: string[];
	/** Names the new folder already has. When any is, nothing moves. */
	blocked: string[];
	/** Names that failed to move. The move stops at the first. */
	failed: string[];
}

/** What a write did: made the file, replaced it, found it already right, or left someone else's note alone. */
export type WriteOutcome = 'created' | 'written' | 'same' | 'foreign' | 'moved';

/**
 * Every read and write of the plugin's own files goes through here, one at a time,
 * so two writes to the same file never race. Writes use `Vault.process` or `Vault.create`.
 */
export class VaultFiles {
	private queue: Promise<unknown> = Promise.resolve();

	constructor(private readonly app: App) {}

	exists(path: string): boolean {
		return this.app.vault.getFileByPath(normalizePath(path)) !== null;
	}

	async read(path: string): Promise<string | null> {
		const file = this.app.vault.getFileByPath(normalizePath(path));
		return file ? this.app.vault.read(file) : null;
	}

	/**
	 * Writes the file only when its contents would change, creating it and its folder if missing.
	 * An existing file is replaced only if `isOwn` accepts what it holds, checked again inside
	 * the atomic `Vault.process` step, and only while it is still at `path`.
	 */
	writeOwned(path: string, content: string, isOwn: (text: string) => boolean): Promise<WriteOutcome> {
		return this.run(async (): Promise<WriteOutcome> => {
			const target = normalizePath(path);
			const file = this.app.vault.getFileByPath(target);
			if (!file) {
				await this.ensureFolder(parentOf(target));
				await this.app.vault.create(target, content);
				return 'created';
			}
			const current = await this.app.vault.read(file);
			if (current === content) return 'same';
			if (!isOwn(current)) return 'foreign';
			let outcome: WriteOutcome = 'same';
			await this.app.vault.process(file, (data) => {
				if (file.path !== target) outcome = 'moved';
				else if (data === content) outcome = 'same';
				else if (!isOwn(data)) outcome = 'foreign';
				else outcome = 'written';
				return outcome === 'written' ? content : data;
			});
			return outcome;
		});
	}

	/** Adds one line to the end of the parked list, creating it if missing. Never changes existing lines. */
	appendParkedLine(path: string, line: string): Promise<void> {
		return this.run(async () => {
			const target = normalizePath(path);
			const file = this.app.vault.getFileByPath(target);
			if (!file) {
				await this.ensureFolder(parentOf(target));
				await this.app.vault.create(target, newParkedFile(line));
				return;
			}
			await this.app.vault.process(file, (data) => appendParked(data, line));
		});
	}

	/**
	 * Moves the named files from one folder to another inside Obsidian, so links to them follow,
	 * in the order given. All or nothing up front: if the new folder already has any of the names,
	 * nothing moves. A failed move stops there, leaving the rest where they were.
	 */
	moveFiles(fromFolder: string, toFolder: string, names: string[]): Promise<MoveResult> {
		return this.run(async () => {
			const result: MoveResult = { moved: [], blocked: [], failed: [] };
			for (const name of names) {
				if (this.app.vault.getAbstractFileByPath(normalizePath(`${toFolder}/${name}`))) result.blocked.push(name);
			}
			if (result.blocked.length > 0) return result;
			for (const name of names) {
				const file = this.app.vault.getFileByPath(normalizePath(`${fromFolder}/${name}`));
				if (!file) continue;
				try {
					await this.ensureFolder(normalizePath(toFolder));
					await this.app.fileManager.renameFile(file, normalizePath(`${toFolder}/${name}`));
					result.moved.push(name);
				} catch (error) {
					logError(error);
					result.failed.push(name);
					break;
				}
			}
			return result;
		});
	}

	/** Waits for every read and write already queued. */
	settled(): Promise<void> {
		return this.queue.then(() => undefined);
	}

	/** A link to a note in the user's own link style, or its plain path if the note is gone. */
	link(path: string, sourcePath: string, subpath?: string): string {
		const file = this.app.vault.getFileByPath(path);
		return file ? this.app.fileManager.generateMarkdownLink(file, sourcePath, subpath) : path;
	}

	private run<T>(task: () => Promise<T>): Promise<T> {
		const result = this.queue.then(task, task);
		this.queue = result.catch(() => undefined);
		return result;
	}

	private async ensureFolder(folder: string): Promise<void> {
		if (!folder) return;
		let path = '';
		for (const part of folder.split('/')) {
			path = path ? `${path}/${part}` : part;
			if (!this.app.vault.getAbstractFileByPath(path)) await this.app.vault.createFolder(path);
		}
	}
}

function parentOf(path: string): string {
	const slash = path.lastIndexOf('/');
	return slash === -1 ? '' : path.slice(0, slash);
}
