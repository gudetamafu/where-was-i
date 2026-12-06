import { noteTitle } from './projects';
import type { ProjectSummary } from './state';
import { cleanLine } from './text';
import { ago, parseStamp, stamp } from './time';

export const MIRROR_NAME = 'Where I was.md';
export const PARKED_NAME = 'Parked.md';

export const MIRROR_FIRST_LINE =
	'*Written by the Where Was I plugin, which rewrites this file. Change next steps from its panel or with the Set next step command.*';

/** What `Where I was.md` says for a project with no next step. */
const NO_NEXT_STEP = 'none yet';

export const PARKED_FIRST_LINE =
	'*Thoughts parked with Where Was I. The plugin only adds lines here: tick them off or delete them when you are done.*';

/** True for text the plugin may replace: its own `Where I was.md`, or an empty note. */
export function isPluginMirror(text: string): boolean {
	return text.trim() === '' || text.replace(/^\uFEFF/, '').startsWith(MIRROR_FIRST_LINE);
}

/** One project section of `Where I was.md`, read back: the link as written, the time, the next step. */
export interface MirrorEntry {
	name: string;
	/** The last note as written: a wikilink, a Markdown link, or a plain path. */
	note: string;
	at: number | null;
	next: string | null;
}

/** Reads `Where I was.md` back into its project sections. The inverse of `renderMirror`. */
export function parseMirror(text: string): MirrorEntry[] {
	const entries: MirrorEntry[] = [];
	let current: MirrorEntry | null = null;
	for (const raw of text.split(/\r?\n/)) {
		const line = raw.trim();
		const heading = /^## (.+)$/.exec(line);
		if (heading?.[1]) {
			current = { name: heading[1].trim(), note: '', at: null, next: null };
			entries.push(current);
			continue;
		}
		const field = current ? /^- (Last note|When|Next step): (.*)$/.exec(line) : null;
		if (!current || !field) continue;
		const value = (field[2] ?? '').trim();
		if (field[1] === 'Last note') current.note = value;
		else if (field[1] === 'When') current.at = parseStamp(value);
		else if (value !== NO_NEXT_STEP) current.next = cleanLine(value) || null;
	}
	return entries.filter((entry) => entry.note !== '');
}

/** The link path inside a wikilink or Markdown link, or the text itself when it's a plain path. */
export function linkTarget(note: string): string | null {
	const wiki = /^!?\[\[([^\]|#]+)(?:#[^\]|]*)?(?:\|[^\]]*)?\]\]$/.exec(note);
	if (wiki?.[1]) return wiki[1].trim();
	const markdown = /^\[[^\]]*\]\(<?([^)>]+?)>?\)$/.exec(note);
	if (markdown?.[1]) {
		const url = markdown[1].replace(/#.*$/, '');
		try {
			return decodeURIComponent(url);
		} catch {
			return url;
		}
	}
	return note.trim() || null;
}


/**
 * The contents of `Where I was.md`: one section per recent project, for you skimming
 * and for an AI assistant reading cold.
 */
export function renderMirror(projects: ProjectSummary[], link: (path: string) => string): string {
	const lines = [MIRROR_FIRST_LINE, ''];
	if (projects.length === 0) lines.push('Nothing yet. Open any note and it will show up here.', '');
	for (const project of projects) {
		lines.push(
			`## ${project.name}`,
			'',
			`- Last note: ${link(project.last.path)}`,
			`- When: ${stamp(project.last.at)}`,
			`- Next step: ${project.next ? project.next.text : NO_NEXT_STEP}`,
			'',
		);
	}
	return `${lines.join('\n').trimEnd()}\n`;
}

/** What `obsidian where-was-i` prints. */
export function renderStatus(projects: ProjectSummary[], now: number, parkedOpen: number): string {
	if (projects.length === 0) return 'Nothing yet. Open any note in Obsidian and Where Was I will remember it.';
	const lines: string[] = [];
	for (const project of projects) {
		lines.push(
			`${project.name}: ${noteTitle(project.last.path)} (${ago(now, project.last.at)})`,
			`  Next step: ${project.next ? project.next.text : 'none yet'}`,
			`  Note: ${project.last.path}`,
		);
	}
	lines.push(`Parked: ${parkedOpen} open`);
	return lines.join('\n');
}

/** What `obsidian where-was-i format=json` prints, for scripts and AI agents. */
export function renderStatusJson(projects: ProjectSummary[], parkedOpen: number): string {
	return JSON.stringify(
		{
			projects: projects.map((project) => ({
				project: project.name,
				folder: project.key,
				note: project.last.path,
				line: project.last.line ?? null,
				lastActive: new Date(project.last.at).toISOString(),
				nextStep: project.next ? project.next.text : null,
			})),
			parkedOpen,
		},
		null,
		2,
	);
}
