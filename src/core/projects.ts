import { cleanFolder, type Settings } from './settings';
import { lastSegment } from './text';

/** A project: by default a top-level folder. */
export interface Project {
	/** The project's folder path, or '' for notes at the top of the vault. */
	key: string;
	/** The name people see. */
	name: string;
}

/** What decides which notes are tracked and which project each belongs to. */
export interface Rules {
	/** The plugin's own folder. Never tracked. */
	ownFolder: string;
	/** Folders whose subfolders are the projects. */
	projectFolders: string[];
	/** Folders whose notes are never tracked. */
	skipFolders: string[];
}

export const ROOT_PROJECT: Readonly<Project> = { key: '', name: 'Vault root' };

export function rulesFrom(settings: Settings): Rules {
	return {
		ownFolder: cleanFolder(settings.folder),
		projectFolders: parseFolderList(settings.projectFolders),
		skipFolders: parseFolderList(settings.skipFolders),
	};
}

/** Reads a one-folder-per-line list. Commas are kept, since folder names can contain them. */
export function parseFolderList(text: string): string[] {
	const folders = new Set<string>();
	for (const line of text.split(/\r?\n/)) {
		const folder = cleanFolder(line);
		if (folder) folders.add(folder);
	}
	return [...folders];
}

/** True when `path` is `folder` itself or anything inside it. */
export function isInside(path: string, folder: string): boolean {
	return path === folder || path.startsWith(`${folder}/`);
}

export function isNotePath(path: string): boolean {
	return /\.md$/i.test(path);
}

/** Markdown notes are tracked unless they sit in the plugin's folder or a skipped folder. */
export function isTracked(path: string, rules: Rules): boolean {
	if (!isNotePath(path)) return false;
	if (rules.ownFolder && isInside(path, rules.ownFolder)) return false;
	return !rules.skipFolders.some((folder) => isInside(path, folder));
}

/**
 * The project a note belongs to.
 *
 * - `DLBBS/Articles/draft.md` belongs to DLBBS.
 * - `draft.md` belongs to the vault root.
 * - With `Projects` listed as a folder that holds projects, `Projects/DLBBS/draft.md`
 *   belongs to DLBBS, and a note directly in `Projects` belongs to Projects.
 */
export function projectOf(path: string, rules: Rules): Project {
	const parts = path.split('/');
	const top = parts[0];
	if (parts.length < 2 || top === undefined) return ROOT_PROJECT;

	let holder = '';
	for (const folder of rules.projectFolders) {
		if (path.startsWith(`${folder}/`) && folder.length > holder.length) holder = folder;
	}
	if (holder) {
		const rest = path.slice(holder.length + 1).split('/');
		const sub = rest[0];
		if (rest.length > 1 && sub !== undefined) return { key: `${holder}/${sub}`, name: sub };
		return { key: holder, name: lastSegment(holder) };
	}
	return { key: top, name: top };
}

/** A note's title as Obsidian shows it: the file name without `.md`. */
export function noteTitle(path: string): string {
	return lastSegment(path).replace(/\.md$/i, '');
}
