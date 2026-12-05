import { normalizePath, type App } from 'obsidian';
import { appendParked, newParkedFile } from './core/parked';

export interface MoveResult {
	moved: string[];
	kept: string[];
}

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

	/** Writes the file only when its contents would change, creating it and its folder if missing. */
	writeIfChanged(path: string, content: string): Promise<boolean> {
		return this.run(async () => {
			const target = normalizePath(path);
			const file = this.app.vault.getFileByPath(target);
			if (!file) {
				await this.ensureFolder(parentOf(target));
				await this.app.vault.create(target, content);
				return true;
			}
			if ((await this.app.vault.read(file)) === content) return false;
			await this.app.vault.process(file, () => content);
			return true;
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
	 * Moves the named files from one folder to another inside Obsidian, so links to them follow.
	 * A file stays where it is if the new folder already has one with that name.
	 */
	moveFiles(fromFolder: string, toFolder: string, names: string[]): Promise<MoveResult> {
		return this.run(async () => {
			const result: MoveResult = { moved: [], kept: [] };
			for (const name of names) {
				const file = this.app.vault.getFileByPath(normalizePath(`${fromFolder}/${name}`));
				if (!file) continue;
				const target = normalizePath(`${toFolder}/${name}`);
				if (this.app.vault.getAbstractFileByPath(target)) {
					result.kept.push(name);
					continue;
				}
				await this.ensureFolder(normalizePath(toFolder));
				await this.app.fileManager.renameFile(file, target);
				result.moved.push(name);
			}
			return result;
		});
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
