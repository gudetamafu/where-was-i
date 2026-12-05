import {
	ItemView,
	Keymap,
	Menu,
	setIcon,
	type HoverParent,
	type HoverPopover,
	type IconName,
	type PaneType,
	type WorkspaceLeaf,
} from 'obsidian';
import { DISPLAY_NAME, ICON, VIEW_TYPE, logError } from '../constants';
import { noteTitle } from '../core/projects';
import type { ProjectSummary } from '../core/state';
import { ago } from '../core/time';
import type WhereWasIPlugin from '../main';
import type { PanelModel } from '../store';

/**
 * The panel: where you were, your next step, and one button to get back in.
 * Opens by itself with the vault. Lives in the main area like a start page;
 * drag it to a sidebar and it stays there.
 */
export class ResumeView extends ItemView implements HoverParent {
	hoverPopover: HoverPopover | null = null;
	private pickUpButton: HTMLButtonElement | null = null;
	/** The "3 minutes ago" labels and the times they count from. */
	private times: Array<{ el: HTMLElement; at: number }> = [];

	constructor(
		leaf: WorkspaceLeaf,
		private readonly plugin: WhereWasIPlugin,
	) {
		super(leaf);
		// Opening a note from here replaces the panel, as with Obsidian's own new tab page.
		this.navigation = true;
	}

	getViewType(): string {
		return VIEW_TYPE;
	}

	getDisplayText(): string {
		return 'Where was I';
	}

	getIcon(): IconName {
		return ICON;
	}

	async onOpen(): Promise<void> {
		this.redraw();
	}

	async onClose(): Promise<void> {
		this.contentEl.empty();
	}

	/** Puts keyboard focus on the main button, so Enter picks up where you left off. */
	focusPickUp(): void {
		this.pickUpButton?.focus();
	}

	/** Brings the "3 minutes ago" labels up to date without rebuilding the panel, so keyboard focus stays put. */
	refreshTimes(): void {
		const now = Date.now();
		for (const { el, at } of this.times) el.setText(ago(now, at));
	}

	/** Rebuilds the panel from the current state. (Not `render` or `open`: Obsidian's views use names like those internally.) */
	redraw(): void {
		const model = this.plugin.store.model();
		const root = this.contentEl;
		root.empty();
		this.pickUpButton = null;
		this.times = [];
		root.addClass('wwi-view');
		const panel = root.createDiv({ cls: 'wwi-panel' });
		const [top, ...others] = model.projects;
		if (top) {
			this.renderTop(panel, top, model.now);
			if (others.length > 0) this.renderOthers(panel, others, model.now);
		} else {
			this.renderEmpty(panel);
		}
		this.renderFooter(panel, model, top);
		if (model.showTip) this.renderTip(panel);
	}

	private renderEmpty(parent: HTMLElement): void {
		const empty = parent.createDiv({ cls: 'wwi-empty' });
		setIcon(empty.createDiv({ cls: 'wwi-empty-icon' }), ICON);
		empty.createDiv({ cls: 'wwi-empty-text', text: 'Open any note and this will remember where you were.' });
	}

	private renderTop(parent: HTMLElement, project: ProjectSummary, now: number): void {
		const card = parent.createDiv({ cls: 'wwi-card' });
		card.addEventListener('contextmenu', (event) => this.showProjectMenu(event, project));

		const head = card.createDiv({ cls: 'wwi-card-head' });
		head.createSpan({ cls: 'wwi-project', text: project.name });
		this.times.push({ el: head.createSpan({ cls: 'wwi-ago', text: ago(now, project.last.at) }), at: project.last.at });

		const note = card.createDiv({ cls: 'wwi-note', text: noteTitle(project.last.path) });
		this.addHoverPreview(note, project.last.path);

		const next = card.createDiv({
			cls: 'wwi-next',
			attr: { role: 'button', tabindex: '0', 'aria-label': 'Set next step' },
		});
		if (project.next) {
			next.createSpan({ cls: 'wwi-next-label', text: 'Next: ' });
			next.createSpan({ cls: 'wwi-next-text', text: project.next.text });
		} else {
			next.addClass('is-empty');
			next.setText('Add a next step');
		}
		this.whenActivated(next, () => this.plugin.actions.promptNextStep(project));

		const button = card.createEl('button', { cls: 'mod-cta wwi-pickup', text: 'Pick up where I left off' });
		this.pickUpButton = button;
		button.addEventListener('click', (event) => this.openProjectNote(project, Keymap.isModEvent(event)));
		button.addEventListener('auxclick', (event) => {
			if (event.button === 1) this.openProjectNote(project, 'tab');
		});
	}

	private renderOthers(parent: HTMLElement, projects: ProjectSummary[], now: number): void {
		const list = parent.createDiv({ cls: 'wwi-list' });
		list.createDiv({ cls: 'wwi-list-heading', text: 'Other recent projects' });
		for (const project of projects) {
			const row = list.createDiv({ cls: 'wwi-row', attr: { role: 'button', tabindex: '0' } });
			const main = row.createDiv({ cls: 'wwi-row-main' });
			main.createSpan({ cls: 'wwi-row-project', text: project.name });
			const note = main.createSpan({ cls: 'wwi-row-note', text: noteTitle(project.last.path) });
			const when = main.createSpan({ cls: 'wwi-row-ago', text: ago(now, project.last.at) });
			this.times.push({ el: when, at: project.last.at });
			if (project.next) row.createDiv({ cls: 'wwi-row-next', text: `Next: ${project.next.text}` });
			this.addHoverPreview(note, project.last.path);
			this.whenActivated(row, (event) => this.openProjectNote(project, Keymap.isModEvent(event)));
			row.addEventListener('auxclick', (event) => {
				if (event.button === 1) this.openProjectNote(project, 'tab');
			});
			row.addEventListener('contextmenu', (event) => this.showProjectMenu(event, project));
		}
	}

	private renderFooter(parent: HTMLElement, model: PanelModel, top: ProjectSummary | undefined): void {
		const { actions } = this.plugin;
		const footer = parent.createDiv({ cls: 'wwi-footer' });
		footer
			.createEl('button', { cls: 'wwi-next-step', text: 'Next step' })
			.addEventListener('click', () => actions.promptNextStep(top));
		footer.createEl('button', { cls: 'wwi-park', text: 'Park' }).addEventListener('click', () => actions.promptPark());
		const parked = footer.createEl('button', {
			cls: 'wwi-parked clickable-icon',
			text: model.parkedOpen > 0 ? `${model.parkedOpen} parked` : 'Nothing parked',
		});
		parked.addEventListener('click', (event) => {
			actions.openParked(Keymap.isModEvent(event)).catch(logError);
		});
	}

	private renderTip(parent: HTMLElement): void {
		const tip = parent.createDiv({ cls: 'wwi-tip' });
		tip.createSpan({
			text: 'Tip: give "Park a thought" and "Set next step" a hotkey in Settings → Hotkeys.',
		});
		tip.createEl('button', { cls: 'wwi-tip-dismiss clickable-icon', text: 'Dismiss' }).addEventListener(
			'click',
			() => {
				this.plugin.store.dismissTip().catch(logError);
			},
		);
	}

	private openProjectNote(project: ProjectSummary, newTab: PaneType | boolean): void {
		this.plugin.actions.openProject(project, { newTab, panelLeaf: this.leaf }).catch(logError);
	}

	private showProjectMenu(event: MouseEvent, project: ProjectSummary): void {
		event.preventDefault();
		const { actions } = this.plugin;
		const menu = new Menu();
		menu.addItem((item) =>
			item
				.setTitle('Open in new tab')
				.setIcon('file-plus')
				.onClick(() => this.openProjectNote(project, 'tab')),
		);
		menu.addItem((item) =>
			item
				.setTitle('Set next step')
				.setIcon('pencil')
				.onClick(() => actions.promptNextStep(project)),
		);
		menu.addSeparator();
		menu.addItem((item) =>
			item
				.setTitle('Remove from the list')
				.setIcon('eye-off')
				.onClick(() => {
					actions.forget(project).catch(logError);
				}),
		);
		menu.showAtMouseEvent(event);
	}

	/** Ctrl-hover shows Obsidian's page preview, the same as a link in a note. */
	private addHoverPreview(el: HTMLElement, path: string): void {
		el.addEventListener('mouseover', (event) => {
			this.app.workspace.trigger('hover-link', {
				event,
				source: VIEW_TYPE,
				hoverParent: this,
				targetEl: el,
				linktext: path,
				sourcePath: '',
			});
		});
	}

	/** Click, Enter or Space. */
	private whenActivated(el: HTMLElement, run: (event: MouseEvent | KeyboardEvent) => void): void {
		el.addEventListener('click', (event) => run(event));
		el.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter' && event.key !== ' ') return;
			event.preventDefault();
			run(event);
		});
	}
}

export const HOVER_SOURCE = { display: DISPLAY_NAME, defaultMod: true };
