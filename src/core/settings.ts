import { isRecord } from './text';

export interface Settings {
	/** Open the panel each time the vault opens. */
	openOnStartup: boolean;
	/** Pick up puts the cursor back on the line you were on. */
	returnToLine: boolean;
	/** How many projects the panel and Where I was.md list. */
	projectsShown: number;
	/** Folders whose subfolders are the projects, one per line, such as `Projects`. */
	projectFolders: string;
	/** Folders whose notes are never tracked, one per line. */
	skipFolders: string;
	/** Where the plugin keeps its two files. */
	folder: string;
}

export const DEFAULT_FOLDER = 'Where Was I';
export const PROJECTS_SHOWN_MIN = 1;
export const PROJECTS_SHOWN_MAX = 10;

export const DEFAULT_SETTINGS: Readonly<Settings> = {
	openOnStartup: true,
	returnToLine: true,
	projectsShown: 5,
	projectFolders: '',
	skipFolders: '',
	folder: DEFAULT_FOLDER,
};

/**
 * Turns a typed folder path into the vault-relative form used everywhere else:
 * forward slashes, no leading or trailing slash, no empty, `.` or `..` parts.
 */
export function cleanFolder(value: string): string {
	return value
		.replace(/\\/g, '/')
		.split('/')
		.map((part) => part.trim())
		.filter((part) => part.length > 0 && part !== '.' && part !== '..')
		.join('/');
}

/** Builds settings from saved data, falling back to the default for anything missing or malformed. */
export function sanitizeSettings(raw: unknown): Settings {
	const input = isRecord(raw) ? raw : {};
	const folder = typeof input.folder === 'string' ? cleanFolder(input.folder) : '';
	return {
		openOnStartup: typeof input.openOnStartup === 'boolean' ? input.openOnStartup : DEFAULT_SETTINGS.openOnStartup,
		returnToLine: typeof input.returnToLine === 'boolean' ? input.returnToLine : DEFAULT_SETTINGS.returnToLine,
		projectsShown: clampCount(input.projectsShown),
		projectFolders: typeof input.projectFolders === 'string' ? input.projectFolders : DEFAULT_SETTINGS.projectFolders,
		skipFolders: typeof input.skipFolders === 'string' ? input.skipFolders : DEFAULT_SETTINGS.skipFolders,
		folder: folder || DEFAULT_SETTINGS.folder,
	};
}

/** Explains what is wrong with a folder setting, or returns undefined when it is fine. */
export function folderProblem(value: string, configDir: string): string | undefined {
	const folder = cleanFolder(value);
	if (!folder) return 'Enter a folder name.';
	if (folder.split('/').some((part) => part.startsWith('.'))) {
		return 'Obsidian hides folders that start with a dot. Pick another name.';
	}
	if (folder === configDir || folder.startsWith(`${configDir}/`)) return 'Pick a folder outside the settings folder.';
	if (/[*"<>:|?]/.test(folder)) return 'Folder names can\'t contain * " < > : | or ?, since Windows can\'t store them.';
	return undefined;
}

function clampCount(value: unknown): number {
	if (typeof value !== 'number' || !Number.isFinite(value)) return DEFAULT_SETTINGS.projectsShown;
	return Math.min(PROJECTS_SHOWN_MAX, Math.max(PROJECTS_SHOWN_MIN, Math.round(value)));
}
