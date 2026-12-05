import { Notice, Plugin, type WorkspaceLeaf } from 'obsidian';
import { Actions } from './actions';
import { registerCli } from './cli';
import { ICON, PANEL_TICK_MS, VIEW_TYPE, logError } from './constants';
import { removeMissing } from './core/state';
import { isInSidebar } from './navigation';
import { Store } from './store';
import { Tracker } from './tracker';
import { HOVER_SOURCE, ResumeView } from './ui/resume-view';
import { WhereWasISettingTab } from './ui/settings-tab';
import { VaultFiles } from './vault-files';

export default class WhereWasIPlugin extends Plugin {
	store!: Store;
	actions!: Actions;
	private opening: Promise<void> | null = null;

	async onload(): Promise<void> {
		// True only when Obsidian is starting up, not when the plugin is turned on or updated mid-session.
		const startingUp = !this.app.workspace.layoutReady;

		this.store = new Store(this, new VaultFiles(this.app), () => this.refreshPanels(), await this.loadData());
		this.actions = new Actions(this.app, this.store);

		this.registerView(VIEW_TYPE, (leaf) => new ResumeView(leaf, this));
		this.registerHoverLinkSource(VIEW_TYPE, HOVER_SOURCE);
		this.addRibbonIcon(ICON, 'Show where you were', () => {
			this.openPanel().catch(logError);
		});
		this.addPanelCommands();
		this.addSettingTab(new WhereWasISettingTab(this.app, this));
		registerCli(this, this.actions);

		this.registerEvent(this.app.workspace.on('quit', (tasks) => tasks.add(() => this.store.flush())));
		this.registerDomEvent(activeDocument, 'visibilitychange', () => {
			if (activeDocument.visibilityState === 'hidden') this.store.flush().catch(logError);
		});
		this.registerInterval(window.setInterval(() => this.refreshPanelTimes(), PANEL_TICK_MS));

		this.app.workspace.onLayoutReady(() => {
			this.whenReady(startingUp).catch(logError);
		});
	}

	/** The user just turned the plugin on: show the panel so they can see it's working. */
	onUserEnable(): void {
		this.openPanel().catch(logError);
	}

	onunload(): void {
		this.store.flush().catch(logError);
	}

	/** Shows the panel, reusing it if it's already open anywhere. */
	openPanel(): Promise<void> {
		this.opening ??= this.revealPanel().finally(() => {
			this.opening = null;
		});
		return this.opening;
	}

	/** Moves the plugin's two files after the folder setting changes. */
	async applyFolderChange(): Promise<void> {
		const change = await this.store.applyFolderChange();
		if (!change) return;
		if (change.kept.length > 0) {
			new Notice(`${change.kept.join(' and ')} stayed in ${change.from}: ${change.to} already has files with those names.`);
		} else if (change.moved.length > 0) {
			new Notice(`Moved ${change.moved.join(' and ')} to ${change.to}.`);
		}
	}

	private async whenReady(startingUp: boolean): Promise<void> {
		const { vault } = this.app;
		await this.store.update(removeMissing(this.store.state, (path) => vault.getFileByPath(path) !== null));
		new Tracker(this.app, this.store).start(this);
		await this.applyFolderChange();
		await this.store.refreshParked();
		await this.store.writeMirror();
		if (startingUp && this.store.settings.openOnStartup) await this.openPanel();
	}

	private addPanelCommands(): void {
		this.addCommand({
			id: 'open-panel',
			name: 'Show where you were',
			callback: () => {
				this.openPanel().catch(logError);
			},
		});
		this.addCommand({
			id: 'pick-up',
			name: 'Pick up where I left off',
			callback: () => {
				this.actions.pickUp().catch(logError);
			},
		});
		this.addCommand({
			id: 'set-next-step',
			name: 'Set next step',
			callback: () => this.actions.promptNextStep(),
		});
		this.addCommand({
			id: 'park-thought',
			name: 'Park a thought',
			callback: () => this.actions.promptPark(),
		});
	}

	private async revealPanel(): Promise<void> {
		const { workspace } = this.app;
		let leaf = workspace.getLeavesOfType(VIEW_TYPE)[0];
		if (!leaf) {
			leaf = this.emptyTab() ?? workspace.getLeaf('tab');
			await leaf.setViewState({ type: VIEW_TYPE, active: true });
		}
		await workspace.revealLeaf(leaf);
		workspace.setActiveLeaf(leaf, { focus: true });
		if (leaf.view instanceof ResumeView) leaf.view.focusPickUp();
	}

	/** An empty "New tab" in the main area, which the panel can use instead of adding a tab. */
	private emptyTab(): WorkspaceLeaf | undefined {
		return this.app.workspace.getLeavesOfType('empty').find((leaf) => !isInSidebar(this.app, leaf));
	}

	private refreshPanels(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof ResumeView) leaf.view.redraw();
		}
	}

	private refreshPanelTimes(): void {
		for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
			if (leaf.view instanceof ResumeView) leaf.view.refreshTimes();
		}
	}
}
