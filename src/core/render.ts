import { noteTitle } from './projects';
import type { ProjectSummary } from './state';
import { ago, stamp } from './time';

export const MIRROR_NAME = 'Where I was.md';
export const PARKED_NAME = 'Parked.md';

export const MIRROR_FIRST_LINE =
	'*Written by the Where Was I plugin, which rewrites this file. Change next steps from its panel or with the Set next step command.*';

export const PARKED_FIRST_LINE =
	'*Thoughts parked with Where Was I. The plugin only adds lines here: tick them off or delete them when you are done.*';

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
			`- Next step: ${project.next ? project.next.text : 'none yet'}`,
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
