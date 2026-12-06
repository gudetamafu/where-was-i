import { isTracked, projectOf, type Project, type Rules } from './projects';
import { cleanLine, isRecord } from './text';

/** The last time a note was opened or edited, and the line the cursor was on. */
export interface Visit {
	path: string;
	at: number;
	line?: number;
}

export interface NextStep {
	/** The project's key (its folder path). */
	project: string;
	text: string;
	at: number;
}

/**
 * Everything the plugin remembers. Visits are unique by path, most recent first.
 * Projects aren't stored: they're worked out from paths when needed, so changing the
 * project settings regroups everything without a migration.
 */
export interface State {
	visits: Visit[];
	nextSteps: NextStep[];
}

export interface ProjectSummary extends Project {
	/** The most recent visit in the project. */
	last: Visit;
	/** The project's recent visits, most recent first, `last` included. */
	notes: Visit[];
	next?: NextStep;
}

/** Notes remembered per project, so deleting the last one falls back to the one before. */
export const NOTES_PER_PROJECT = 5;
/** Projects remembered in all. */
export const MAX_PROJECTS = 50;

export function emptyState(): State {
	return { visits: [], nextSteps: [] };
}

/** Builds state from saved data, dropping anything malformed. A note listed twice keeps its newest visit. */
export function sanitizeState(raw: unknown): State {
	if (!isRecord(raw)) return emptyState();
	const candidates: Visit[] = [];
	for (const item of Array.isArray(raw.visits) ? raw.visits : []) {
		if (!isRecord(item) || typeof item.path !== 'string' || !isTime(item.at)) continue;
		const visit: Visit = { path: item.path, at: item.at };
		if (typeof item.line === 'number' && Number.isInteger(item.line) && item.line >= 0) visit.line = item.line;
		candidates.push(visit);
	}
	candidates.sort((a, b) => b.at - a.at);
	const visits = uniqueBy(candidates, (visit) => visit.path);

	const nextSteps: NextStep[] = [];
	const projects = new Set<string>();
	for (const item of Array.isArray(raw.nextSteps) ? raw.nextSteps : []) {
		if (!isRecord(item) || typeof item.project !== 'string' || typeof item.text !== 'string' || !isTime(item.at)) continue;
		const text = cleanLine(item.text);
		if (!text || projects.has(item.project)) continue;
		projects.add(item.project);
		nextSteps.push({ project: item.project, text, at: item.at });
	}
	return { visits, nextSteps };
}

/** One project as `Where I was.md` lists it, with its last note resolved to a path. */
export interface MirrorProject {
	path: string;
	at: number;
	next: string | null;
}

/**
 * Rebuilds state from what `Where I was.md` says, for a start with no saved data, such as
 * after a reinstall: each project's last note, when, and its next step.
 */
export function stateFromMirror(projects: MirrorProject[], rules: Rules): State {
	let state = emptyState();
	const oldestFirst = projects.filter((project) => isTracked(project.path, rules)).sort((a, b) => a.at - b.at);
	for (const project of oldestFirst) {
		state = recordVisit(state, project.path, project.at, rules);
		if (project.next) state = setNextStep(state, projectOf(project.path, rules).key, project.next, project.at);
	}
	return state;
}

/** Records that a note was opened or edited now. Keeps the known line unless a new one is given. */
export function recordVisit(state: State, path: string, at: number, rules: Rules, line?: number): State {
	const previous = state.visits.find((visit) => visit.path === path);
	const visit: Visit = { path, at };
	const keptLine = line ?? previous?.line;
	if (keptLine !== undefined) visit.line = keptLine;
	const visits = [visit, ...state.visits.filter((item) => item.path !== path)];
	return { ...state, visits: prune(visits, rules) };
}

/** Updates the remembered cursor line of a note already visited. Returns the same state when nothing changes. */
export function setLine(state: State, path: string, line: number): State {
	const index = state.visits.findIndex((visit) => visit.path === path);
	const current = state.visits[index];
	if (current === undefined || current.line === line) return state;
	const visits = state.visits.slice();
	visits[index] = { ...current, line };
	return { ...state, visits };
}

/** Sets a project's next step. Empty text clears it. */
export function setNextStep(state: State, project: string, text: string, at: number): State {
	const clean = cleanLine(text);
	const others = state.nextSteps.filter((step) => step.project !== project);
	return { ...state, nextSteps: clean ? [...others, { project, text: clean, at }] : others };
}

export function nextStepFor(state: State, project: string): NextStep | undefined {
	return state.nextSteps.find((step) => step.project === project);
}

/**
 * Follows a rename or move of a note or folder. Visits under the old path move with it,
 * and so do next steps whose project folder moved.
 */
export function renamePath(state: State, oldPath: string, newPath: string): State {
	const move = (path: string): string => {
		if (path === oldPath) return newPath;
		if (path.startsWith(`${oldPath}/`)) return newPath + path.slice(oldPath.length);
		return path;
	};
	let changed = false;
	const visits = state.visits.map((visit) => {
		const path = move(visit.path);
		if (path === visit.path) return visit;
		changed = true;
		return { ...visit, path };
	});
	const nextSteps = state.nextSteps.map((step) => {
		if (step.project === '') return step;
		const project = move(step.project);
		if (project === step.project) return step;
		changed = true;
		return { ...step, project };
	});
	if (!changed) return state;
	return { visits: uniqueBy(visits, (visit) => visit.path), nextSteps: latestPerProject(nextSteps) };
}

/** Follows a delete. A deleted folder also takes the next steps of projects inside it. */
export function removePath(state: State, path: string): State {
	const gone = (item: string): boolean => item === path || item.startsWith(`${path}/`);
	const visits = state.visits.filter((visit) => !gone(visit.path));
	const nextSteps = state.nextSteps.filter((step) => step.project === '' || !gone(step.project));
	if (visits.length === state.visits.length && nextSteps.length === state.nextSteps.length) return state;
	return { visits, nextSteps };
}

/** Drops visits to notes that no longer exist, such as notes deleted while the plugin was off. */
export function removeMissing(state: State, exists: (path: string) => boolean): State {
	const visits = state.visits.filter((visit) => exists(visit.path));
	return visits.length === state.visits.length ? state : { ...state, visits };
}

/** Removes a project from the list and drops its next step. Notes aren't touched. */
export function forgetProject(state: State, key: string, rules: Rules): State {
	return {
		visits: state.visits.filter((visit) => projectOf(visit.path, rules).key !== key),
		nextSteps: state.nextSteps.filter((step) => step.project !== key),
	};
}

/** The most recent projects, most recent first, each with its recent notes and next step. */
export function recentProjects(state: State, rules: Rules, limit: number): ProjectSummary[] {
	const projects = new Map<string, ProjectSummary>();
	for (const visit of state.visits) {
		if (!isTracked(visit.path, rules)) continue;
		const project = projectOf(visit.path, rules);
		const known = projects.get(project.key);
		if (known) {
			known.notes.push(visit);
			continue;
		}
		if (projects.size >= limit) continue;
		const summary: ProjectSummary = { ...project, last: visit, notes: [visit] };
		const next = nextStepFor(state, project.key);
		if (next) summary.next = next;
		projects.set(project.key, summary);
	}
	return [...projects.values()];
}

/** Keeps the most recent notes of each project and the most recent projects. */
export function prune(visits: Visit[], rules: Rules): Visit[] {
	const counts = new Map<string, number>();
	const kept: Visit[] = [];
	for (const visit of visits) {
		const key = projectOf(visit.path, rules).key;
		const count = counts.get(key) ?? 0;
		if (count === 0 && counts.size >= MAX_PROJECTS) continue;
		if (count >= NOTES_PER_PROJECT) continue;
		counts.set(key, count + 1);
		kept.push(visit);
	}
	return kept;
}

function latestPerProject(steps: NextStep[]): NextStep[] {
	const sorted = steps.slice().sort((a, b) => b.at - a.at);
	return uniqueBy(sorted, (step) => step.project);
}

function uniqueBy<T>(items: T[], key: (item: T) => string): T[] {
	const seen = new Set<string>();
	return items.filter((item) => {
		const k = key(item);
		if (seen.has(k)) return false;
		seen.add(k);
		return true;
	});
}

/** The latest time a JavaScript Date can hold. Anything later can't be shown as a date. */
const LATEST_TIME = 8.64e15;

function isTime(value: unknown): value is number {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= LATEST_TIME;
}
