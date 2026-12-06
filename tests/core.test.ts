import { describe, expect, it } from 'vitest';
import { appendParked, countOpenParked, newParkedFile, parkedLine } from '../src/core/parked';
import { isTracked, noteTitle, parseFolderList, projectOf, rulesFrom, type Rules } from '../src/core/projects';
import {
	MIRROR_FIRST_LINE,
	PARKED_FIRST_LINE,
	isPluginMirror,
	linkTarget,
	parseMirror,
	renderMirror,
	renderStatus,
	renderStatusJson,
} from '../src/core/render';
import { DEFAULT_SETTINGS, cleanFolder, folderProblem, sanitizeSettings } from '../src/core/settings';
import {
	MAX_PROJECTS,
	NOTES_PER_PROJECT,
	emptyState,
	forgetProject,
	recentProjects,
	recordVisit,
	removeMissing,
	removePath,
	renamePath,
	sanitizeState,
	setLine,
	setNextStep,
	stateFromMirror,
	type State,
} from '../src/core/state';
import { ago, parseStamp, stamp } from '../src/core/time';

const T0 = Date.UTC(2026, 10, 26, 14, 5); // 2026-11-26 14:05 UTC
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
const rules: Rules = rulesFrom(DEFAULT_SETTINGS);
const link = (path: string): string => `[[${noteTitle(path)}]]`;

function visit(state: State, path: string, at: number, line?: number): State {
	return recordVisit(state, path, at, rules, line);
}

describe('projects', () => {
	it('treats each top-level folder as a project and root notes as Vault root', () => {
		expect(projectOf('DLBBS/Articles/draft.md', rules)).toEqual({ key: 'DLBBS', name: 'DLBBS' });
		expect(projectOf('draft.md', rules)).toEqual({ key: '', name: 'Vault root' });
	});

	it('uses the subfolders of a folder that holds projects', () => {
		const nested = rulesFrom({ ...DEFAULT_SETTINGS, projectFolders: 'Projects\nWork/Clients/' });
		expect(projectOf('Projects/DLBBS/Articles/draft.md', nested)).toEqual({ key: 'Projects/DLBBS', name: 'DLBBS' });
		expect(projectOf('Projects/loose.md', nested)).toEqual({ key: 'Projects', name: 'Projects' });
		expect(projectOf('Work/Clients/Acme/brief.md', nested)).toEqual({ key: 'Work/Clients/Acme', name: 'Acme' });
		expect(projectOf('Work/notes.md', nested)).toEqual({ key: 'Work', name: 'Work' });
		expect(projectOf('Website/index.md', nested)).toEqual({ key: 'Website', name: 'Website' });
	});

	it('tracks Markdown notes outside its own folder and the skipped folders', () => {
		const skipping = rulesFrom({ ...DEFAULT_SETTINGS, skipFolders: 'Templates\n Archive/Old ' });
		expect(isTracked('DLBBS/a.md', skipping)).toBe(true);
		expect(isTracked('DLBBS/a.canvas', skipping)).toBe(false);
		expect(isTracked('Where Was I/Parked.md', skipping)).toBe(false);
		expect(isTracked('Where Was I extra/a.md', skipping)).toBe(true);
		expect(isTracked('Templates/daily.md', skipping)).toBe(false);
		expect(isTracked('Archive/Old/x.md', skipping)).toBe(false);
		expect(isTracked('Archive/New/x.md', skipping)).toBe(true);
	});

	it('reads folder lists one per line, keeping commas', () => {
		expect(parseFolderList(' Projects/ \n\n/Work\\Clients\nA, B\nProjects')).toEqual(['Projects', 'Work/Clients', 'A, B']);
	});
});

describe('settings', () => {
	it('fills in defaults and repairs bad values', () => {
		expect(sanitizeSettings(undefined)).toEqual(DEFAULT_SETTINGS);
		const repaired = sanitizeSettings({ openOnStartup: 'yes', projectsShown: 99, folder: '  /Meta//WWI/ ' });
		expect(repaired.openOnStartup).toBe(true);
		expect(repaired.projectsShown).toBe(10);
		expect(repaired.folder).toBe('Meta/WWI');
		expect(sanitizeSettings({ folder: '///' }).folder).toBe('Where Was I');
		expect(sanitizeSettings({ projectsShown: 0 }).projectsShown).toBe(1);
	});

	it('explains a bad folder', () => {
		expect(cleanFolder('a/./b/../c')).toBe('a/b/c');
		expect(folderProblem('', '.obsidian')).toBe('Enter a folder name.');
		expect(folderProblem('Meta/.hidden', '.obsidian')).toMatch(/dot/);
		expect(folderProblem('Where Was I', '.obsidian')).toBeUndefined();
	});
});

describe('state', () => {
	it('keeps one visit per note, most recent first, and remembers the line', () => {
		let state = visit(emptyState(), 'A/a.md', T0, 4);
		state = visit(state, 'B/b.md', T0 + MIN);
		state = visit(state, 'A/a.md', T0 + 2 * MIN);
		expect(state.visits.map((v) => v.path)).toEqual(['A/a.md', 'B/b.md']);
		expect(state.visits[0]).toEqual({ path: 'A/a.md', at: T0 + 2 * MIN, line: 4 });
		expect(setLine(state, 'A/a.md', 9).visits[0]?.line).toBe(9);
		expect(setLine(state, 'A/a.md', 4)).toBe(state);
		expect(setLine(state, 'missing.md', 1)).toBe(state);
	});

	it('lists recent projects with their last note and next step', () => {
		let state = visit(emptyState(), 'A/one.md', T0);
		state = visit(state, 'B/two.md', T0 + MIN);
		state = visit(state, 'A/three.md', T0 + 2 * MIN);
		state = setNextStep(state, 'A', '  fix   section 2 ', T0);
		const projects = recentProjects(state, rules, 5);
		expect(projects.map((p) => [p.name, p.last.path, p.next?.text])).toEqual([
			['A', 'A/three.md', 'fix section 2'],
			['B', 'B/two.md', undefined],
		]);
		expect(projects[0]?.notes.map((n) => n.path)).toEqual(['A/three.md', 'A/one.md']);
		expect(recentProjects(state, rules, 1)).toHaveLength(1);
	});

	it('clears a next step on empty text', () => {
		const state = setNextStep(setNextStep(emptyState(), 'A', 'x', T0), 'A', '   ', T0);
		expect(state.nextSteps).toEqual([]);
	});

	it('follows renames of notes and of project folders', () => {
		let state = visit(emptyState(), 'A/old.md', T0);
		state = visit(state, 'A/sub/deep.md', T0 + MIN);
		state = setNextStep(state, 'A', 'ship it', T0);
		const renamedNote = renamePath(state, 'A/old.md', 'A/new.md');
		expect(renamedNote.visits.map((v) => v.path)).toEqual(['A/sub/deep.md', 'A/new.md']);
		const renamedFolder = renamePath(state, 'A', 'Alpha');
		expect(renamedFolder.visits.map((v) => v.path)).toEqual(['Alpha/sub/deep.md', 'Alpha/old.md']);
		expect(renamedFolder.nextSteps).toEqual([{ project: 'Alpha', text: 'ship it', at: T0 }]);
		expect(renamePath(state, 'Z', 'Y')).toBe(state);
	});

	it('follows deletes, and a deleted project folder takes its next step along', () => {
		let state = visit(emptyState(), 'A/a.md', T0);
		state = visit(state, 'A/b.md', T0 + MIN);
		state = setNextStep(state, 'A', 'step', T0);
		const noteGone = removePath(state, 'A/b.md');
		expect(recentProjects(noteGone, rules, 5)[0]?.last.path).toBe('A/a.md');
		expect(noteGone.nextSteps).toHaveLength(1);
		const folderGone = removePath(state, 'A');
		expect(folderGone).toEqual({ visits: [], nextSteps: [] });
		expect(removeMissing(state, (path) => path !== 'A/a.md').visits.map((v) => v.path)).toEqual(['A/b.md']);
	});

	it('forgets a project without touching others', () => {
		let state = visit(emptyState(), 'A/a.md', T0);
		state = visit(state, 'B/b.md', T0 + MIN);
		state = setNextStep(state, 'A', 'step', T0);
		const forgotten = forgetProject(state, 'A', rules);
		expect(forgotten.visits.map((v) => v.path)).toEqual(['B/b.md']);
		expect(forgotten.nextSteps).toEqual([]);
	});

	it('caps notes per project and the number of projects', () => {
		let state = emptyState();
		for (let i = 0; i < NOTES_PER_PROJECT + 3; i++) state = visit(state, `A/${i}.md`, T0 + i);
		expect(state.visits).toHaveLength(NOTES_PER_PROJECT);
		for (let i = 0; i < MAX_PROJECTS + 5; i++) state = visit(state, `P${i}/x.md`, T0 + 100 + i);
		expect(new Set(state.visits.map((v) => v.path.split('/')[0])).size).toBe(MAX_PROJECTS);
	});

	it('loads only well-formed saved data', () => {
		const state = sanitizeState({
			visits: [
				{ path: 'A/a.md', at: T0, line: 3 },
				{ path: 'A/a.md', at: T0 - 1 },
				{ path: 'B/b.md', at: 'yesterday' },
				{ path: 'C/c.md', at: T0 + 1, line: -2 },
				null,
			],
			nextSteps: [{ project: 'A', text: ' go ', at: T0 }, { project: 'A', text: 'dup', at: T0 }, { project: 'B' }],
		});
		expect(state.visits).toEqual([
			{ path: 'C/c.md', at: T0 + 1 },
			{ path: 'A/a.md', at: T0, line: 3 },
		]);
		expect(state.nextSteps).toEqual([{ project: 'A', text: 'go', at: T0 }]);
		expect(sanitizeState('nonsense')).toEqual(emptyState());
	});

	it('treats a folder named like an object property as an ordinary project', () => {
		const state = setNextStep(visit(emptyState(), 'constructor/a.md', T0), 'constructor', 'works', T0);
		expect(recentProjects(state, rules, 5)[0]?.next?.text).toBe('works');
		expect(recentProjects(visit(emptyState(), '__proto__/a.md', T0), rules, 5)[0]?.next).toBeUndefined();
	});
});

describe('time', () => {
	it('stamps local time', () => {
		expect(stamp(T0)).toBe('2026-11-26 14:05');
	});

	it('says how long ago in plain words', () => {
		expect(ago(T0, T0 - 10_000)).toBe('just now');
		expect(ago(T0, T0 - MIN)).toBe('1 minute ago');
		expect(ago(T0, T0 - 5 * MIN)).toBe('5 minutes ago');
		expect(ago(T0, T0 - 3 * 60 * MIN)).toBe('3 hours ago');
		expect(ago(T0, T0 - 30 * 60 * MIN)).toBe('yesterday');
		expect(ago(T0, T0 - 3 * DAY)).toBe('3 days ago');
		expect(ago(T0, T0 - 14 * DAY)).toBe('2 weeks ago');
		expect(ago(T0, T0 - 65 * DAY)).toBe('2 months ago');
		expect(ago(T0, T0 - 800 * DAY)).toBe('2 years ago');
		expect(ago(T0, T0 + MIN)).toBe('just now');
	});
});

describe('render', () => {
	it('writes Where I was.md with a first line that says the plugin owns it', () => {
		let state = visit(emptyState(), 'DLBBS/Articles/Procedural Problem draft.md', T0);
		state = visit(state, 'Website/index.md', T0 + MIN);
		state = setNextStep(state, 'DLBBS', 'fix section 2', T0);
		const text = renderMirror(recentProjects(state, rules, 5), link);
		expect(text.split('\n')[0]).toBe(MIRROR_FIRST_LINE);
		expect(text).toContain(
			'## DLBBS\n\n- Last note: [[Procedural Problem draft]]\n- When: 2026-11-26 14:05\n- Next step: fix section 2\n',
		);
		expect(text).toContain('## Website\n\n- Last note: [[index]]\n- When: 2026-11-26 14:06\n- Next step: none yet\n');
		expect(text.indexOf('## Website')).toBeLessThan(text.indexOf('## DLBBS'));
		expect(text.endsWith('\n')).toBe(true);
		expect(renderMirror([], link)).toContain('Nothing yet');
	});

	it('prints status for the command line, as text and as JSON', () => {
		const state = setNextStep(visit(emptyState(), 'DLBBS/a.md', T0, 7), 'DLBBS', 'fix it', T0);
		const projects = recentProjects(state, rules, 5);
		expect(renderStatus(projects, T0 + 3 * DAY, 2)).toBe(
			'DLBBS: a (3 days ago)\n  Next step: fix it\n  Note: DLBBS/a.md\nParked: 2 open',
		);
		expect(JSON.parse(renderStatusJson(projects, 2))).toEqual({
			projects: [
				{
					project: 'DLBBS',
					folder: 'DLBBS',
					note: 'DLBBS/a.md',
					line: 7,
					lastActive: '2026-11-26T14:05:00.000Z',
					nextStep: 'fix it',
				},
			],
			parkedOpen: 2,
		});
		expect(renderStatus([], T0, 0)).toMatch(/^Nothing yet/);
	});
});

describe('parked list', () => {
	it('formats a parked line with time, text and link', () => {
		expect(parkedLine(T0, 'idea for\narticle 3', '[[Procedural Problem draft]]')).toBe(
			'- [ ] 2026-11-26 14:05 · idea for article 3 · [[Procedural Problem draft]]',
		);
		expect(parkedLine(T0, 'loose thought')).toBe('- [ ] 2026-11-26 14:05 · loose thought');
	});

	it('appends without touching what is there', () => {
		const line = '- [ ] new';
		expect(newParkedFile(line)).toBe(`${PARKED_FIRST_LINE}\n\n- [ ] new\n`);
		expect(appendParked('- [x] old', line)).toBe('- [x] old\n- [ ] new\n');
		expect(appendParked('- [x] old\n', line)).toBe('- [x] old\n- [ ] new\n');
		expect(appendParked('', line)).toBe('- [ ] new\n');
	});

	it('counts only unticked tasks', () => {
		const text = [
			PARKED_FIRST_LINE,
			'- [ ] one',
			'- [x] done',
			'  * [ ] nested',
			'1. [ ] numbered',
			'- [-] cancelled',
			'- [ ]',
			'- [ ]x not a task',
			'plain [ ] text',
		].join('\n');
		expect(countOpenParked(text)).toBe(4);
	});
});

describe('1.0.3 fixes', () => {
	it('drops a time no date can show, so status and the mirror never break', () => {
		const state = sanitizeState({ visits: [{ path: 'A/a.md', at: 1e20 }, { path: 'B/b.md', at: T0 }], nextSteps: [] });
		expect(state.visits.map((v) => v.path)).toEqual(['B/b.md']);
		expect(() => renderStatusJson(recentProjects(state, rules, 5), 0)).not.toThrow();
	});

	it('keeps the newest visit when saved data lists a note twice', () => {
		const state = sanitizeState({
			visits: [
				{ path: 'A/a.md', at: T0, line: 1 },
				{ path: 'A/a.md', at: T0 + MIN, line: 9 },
			],
			nextSteps: [],
		});
		expect(state.visits).toEqual([{ path: 'A/a.md', at: T0 + MIN, line: 9 }]);
	});

	it("refuses folder names Windows can't store", () => {
		for (const name of ['A:B', 'What?', 'a*b', 'x<y', 'x>y', 'a|b', 'say "hi"']) {
			expect(folderProblem(name, '.obsidian')).toMatch(/can't contain/);
		}
		expect(folderProblem('Meta/Where Was I', '.obsidian')).toBeUndefined();
	});

	it('reads its own mirror back: link, time and next step', () => {
		let state = visit(emptyState(), 'Novel/Chapter 1.md', T0);
		state = visit(state, 'Garden/Seed list.md', T0 + DAY);
		state = setNextStep(state, 'Novel', 'fix the ending', T0);
		const text = renderMirror(recentProjects(state, rules, 5), link);
		expect(isPluginMirror(text)).toBe(true);
		expect(parseMirror(text)).toEqual([
			{ name: 'Garden', note: '[[Seed list]]', at: T0 + DAY, next: null },
			{ name: 'Novel', note: '[[Chapter 1]]', at: T0, next: 'fix the ending' },
		]);
		const paths: Record<string, string> = { 'Seed list': 'Garden/Seed list.md', 'Chapter 1': 'Novel/Chapter 1.md' };
		const back = stateFromMirror(
			parseMirror(text).map((entry) => ({ path: paths[linkTarget(entry.note)!]!, at: entry.at!, next: entry.next })),
			rules,
		);
		expect(back.visits.map((v) => [v.path, v.at])).toEqual([
			['Garden/Seed list.md', T0 + DAY],
			['Novel/Chapter 1.md', T0],
		]);
		expect(back.nextSteps).toEqual([{ project: 'Novel', text: 'fix the ending', at: T0 }]);
	});

	it('finds the note in every link style Obsidian writes', () => {
		expect(linkTarget('[[Chapter 1]]')).toBe('Chapter 1');
		expect(linkTarget('[[Novel/Chapter 1|Chapter 1]]')).toBe('Novel/Chapter 1');
		expect(linkTarget('[[Chapter 1#Ending]]')).toBe('Chapter 1');
		expect(linkTarget('[Chapter 1](Novel/Chapter%201.md)')).toBe('Novel/Chapter 1.md');
		expect(linkTarget('[Chapter 1](<Novel/Chapter 1.md>)')).toBe('Novel/Chapter 1.md');
		expect(linkTarget('Novel/Gone.md')).toBe('Novel/Gone.md');
	});

	it('reads a stamp back as the time it was written', () => {
		expect(parseStamp(stamp(T0))).toBe(T0);
		expect(parseStamp('yesterday')).toBeNull();
	});

	it("treats only its own first line, or an empty note, as the plugin's", () => {
		expect(isPluginMirror('')).toBe(true);
		expect(isPluginMirror(`\uFEFF${MIRROR_FIRST_LINE}\n`)).toBe(true);
		expect(isPluginMirror('My own notes\n## Novel\n')).toBe(false);
	});
});
