import { MarkdownView, Notice, type App, type CliData, type PaneType } from 'obsidian';
import { logError } from './constants';
import { parkedLine } from './core/parked';
import { isInside, isTracked, projectOf, type Project } from './core/projects';
import { renderStatus, renderStatusJson } from './core/render';
import {
	MAX_PROJECTS,
	forgetProject,
	nextStepFor,
	removePath,
	setNextStep,
	type ProjectSummary,
} from './core/state';
import { cleanLine } from './core/text';
import { openNote, type OpenOptions } from './navigation';
import type { Store } from './store';
import { LineModal } from './ui/line-modal';

/** The note and line you were on when you parked a thought. */
interface ParkContext {
	path: string;
	line?: number;
}

/** What the commands, the panel and the CLI do. */
export class Actions {
	constructor(
		private readonly app: App,
		private readonly store: Store,
	) {}

	/** Opens the most recent project's last note, on the line you left it. */
	async pickUp(options: Omit<OpenOptions, 'line'> = {}): Promise<void> {
		const [top] = this.store.projects(1);
		if (!top) {
			new Notice('Nothing to pick up yet. Open any note and Where Was I will remember it.');
			return;
		}
		await this.openProject(top, options);
	}

	/** Opens a project's last note, falling back to the one before if it has gone. */
	async openProject(project: ProjectSummary, options: Omit<OpenOptions, 'line'> = {}): Promise<void> {
		for (const visit of project.notes) {
			const line = this.store.settings.returnToLine ? visit.line : undefined;
			if (await openNote(this.app, visit.path, { ...options, line })) return;
			await this.store.update(removePath(this.store.state, visit.path));
		}
		new Notice(`The recent notes in ${project.name} aren't there anymore.`);
	}

	/** Asks for the next step of a project: the one given, the open note's, or the most recent. */
	promptNextStep(project?: Project): void {
		const target = project ?? this.currentProject();
		if (!target) {
			new Notice('Open a note first, so Where Was I knows which project the next step is for.');
			return;
		}
		new LineModal(this.app, {
			title: `Next step for ${target.name}?`,
			value: nextStepFor(this.store.state, target.key)?.text ?? '',
			placeholder: 'What you will do next',
			onSubmit: (text) => {
				this.setNextStep(target, text).catch(logError);
			},
		}).open();
	}

	async setNextStep(project: Project, text: string): Promise<string> {
		const clean = cleanLine(text);
		await this.store.update(setNextStep(this.store.state, project.key, clean, Date.now()), 'now');
		const message = clean ? 'Next step saved' : 'Next step cleared';
		new Notice(message);
		return message;
	}

	/**
	 * Asks for a thought to park, remembering the note and line you're on right now.
	 * If it can't be added to the parked list, the box comes back with the text in it.
	 */
	promptPark(context: ParkContext | null = this.parkContext(), value = ''): void {
		new LineModal(this.app, {
			title: 'Park a thought',
			value,
			placeholder: 'It will wait in the parked list',
			onSubmit: (text) => {
				this.park(text, context).catch((error: unknown) => {
					logError(error);
					new Notice("Couldn't add that to the parked list. Here it is again, so it isn't lost.");
					this.promptPark(context, text);
				});
			},
		}).open();
	}

	/**
	 * Adds a thought to the parked list, with a link back to the section you were in. Returns false for empty text.
	 * Fails only if the line wasn't added: a failed count refresh afterwards is logged, not thrown.
	 */
	async park(text: string, context: ParkContext | null): Promise<boolean> {
		const clean = cleanLine(text);
		if (!clean) return false;
		const target = this.store.parkedPath();
		const link = context ? this.store.files.link(context.path, target, this.sectionAt(context)) : undefined;
		await this.store.files.appendParkedLine(target, parkedLine(Date.now(), clean, link));
		await this.store.refreshParked().catch(logError);
		new Notice('Parked');
		return true;
	}

	async openParked(newTab: PaneType | boolean = false): Promise<void> {
		const file = this.app.vault.getFileByPath(this.store.parkedPath());
		if (!file) {
			new Notice('Nothing parked yet.');
			return;
		}
		await this.app.workspace.getLeaf(newTab).openFile(file, { active: true });
	}

	/** Drops a project from the panel and from Where I was.md. Its notes stay as they are. */
	async forget(project: Project): Promise<void> {
		await this.store.update(forgetProject(this.store.state, project.key, this.store.rules()), 'now');
		new Notice(`${project.name} is off the list. Its notes are untouched.`);
	}

	/** `obsidian where-was-i [format=json]` */
	cliStatus(params: CliData): string {
		const projects = this.store.projects();
		if (params.format === 'json') return renderStatusJson(projects, this.store.parkedOpen);
		return renderStatus(projects, Date.now(), this.store.parkedOpen);
	}

	/**
	 * `obsidian where-was-i:next text=<text> [project=<name>]`. `text=` with nothing after it clears the step.
	 * A bare `text` flag reaches the plugin as the word `true`, so it, like a missing text, changes nothing.
	 */
	async cliNext(params: CliData): Promise<string> {
		const text = params.text;
		if (text === undefined || text === 'true') {
			return 'Give the next step as text="...". To clear it, give text= with nothing after it.';
		}
		const found = params.project === undefined ? this.store.projects(1)[0] : this.findProject(params.project);
		if (typeof found === 'string') return found;
		if (!found) return 'No recent project yet. Open a note in Obsidian first.';
		const message = await this.setNextStep(found, text);
		return `${message} for ${found.name}.`;
	}

	/** `obsidian where-was-i:park text=<text>` */
	async cliPark(params: CliData): Promise<string> {
		const text = params.text === undefined || params.text === 'true' ? '' : params.text;
		return (await this.park(text, null)) ? 'Parked.' : 'Nothing to park: give it some text.';
	}

	/** The open note's project, or else the most recent one. */
	currentProject(): Project | null {
		const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
		const rules = this.store.rules();
		if (file && isTracked(file.path, rules)) return projectOf(file.path, rules);
		return this.store.projects(1)[0] ?? null;
	}

	/** A recent project by folder, or by a name only one recent project has. Otherwise, a message saying why not. */
	private findProject(name: string): ProjectSummary | string {
		const wanted = name.trim().toLowerCase();
		const all = this.store.projects(MAX_PROJECTS);
		const byFolder = all.find((project) => project.key.toLowerCase() === wanted);
		if (byFolder) return byFolder;
		const byName = all.filter((project) => project.name.toLowerCase() === wanted);
		const [only, second] = byName;
		if (only && !second) return only;
		if (only) {
			const folders = byName.map((project) => project.key).join(', ');
			return `More than one recent project is called ${name}: ${folders}. Give the folder instead, such as project="${only.key}". Nothing was changed.`;
		}
		return `No recent project called ${name}. Nothing was changed.`;
	}

	private parkContext(): ParkContext | null {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		const file = view?.file;
		if (!view || !file || isInside(file.path, this.store.rules().ownFolder)) return null;
		if (view.getMode() !== 'source') return { path: file.path };
		return { path: file.path, line: view.editor.getCursor().line };
	}

	/**
	 * `#Heading` for the heading above the line, when it makes a safe link. Under the note's
	 * title heading (a level 1 heading before any other) the plain note link says the same.
	 */
	private sectionAt(context: ParkContext): string | undefined {
		if (context.line === undefined) return undefined;
		const file = this.app.vault.getFileByPath(context.path);
		const headings = file ? (this.app.metadataCache.getFileCache(file)?.headings ?? []) : [];
		let index = -1;
		for (const [i, heading] of headings.entries()) {
			if (heading.position.start.line > context.line) break;
			index = i;
		}
		const found = headings[index];
		if (!found || (index === 0 && found.level === 1)) return undefined;
		if (/[[\]|#^\\:%]/.test(found.heading)) return undefined;
		return `#${found.heading}`;
	}
}
