import { PluginSettingTab, type App, type SettingDefinitionItem } from 'obsidian';
import { logError } from '../constants';
import {
	DEFAULT_FOLDER,
	DEFAULT_SETTINGS,
	PROJECTS_SHOWN_MAX,
	PROJECTS_SHOWN_MIN,
	folderProblem,
} from '../core/settings';
import type WhereWasIPlugin from '../main';

/** Every setting is optional and starts with a value that works. */
export class WhereWasISettingTab extends PluginSettingTab {
	constructor(
		app: App,
		private readonly owner: WhereWasIPlugin,
	) {
		super(app, owner);
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [
			{
				name: 'Open on startup',
				desc: 'Show where you were each time the vault opens. If you leave the panel open, Obsidian also brings it back like any other tab. The "Show where you were" command opens it any time.',
				control: { type: 'toggle', key: 'openOnStartup', defaultValue: DEFAULT_SETTINGS.openOnStartup },
			},
			{
				name: 'Return to your line',
				desc: 'Picking up puts the cursor back on the line you were on.',
				control: { type: 'toggle', key: 'returnToLine', defaultValue: DEFAULT_SETTINGS.returnToLine },
			},
			{
				name: 'Projects shown',
				desc: 'How many recent projects the panel and the Where I was note list.',
				control: {
					type: 'slider',
					key: 'projectsShown',
					min: PROJECTS_SHOWN_MIN,
					max: PROJECTS_SHOWN_MAX,
					step: 1,
					defaultValue: DEFAULT_SETTINGS.projectsShown,
				},
			},
			{
				name: 'Folders that hold projects',
				desc: 'Each top-level folder counts as a project. If you keep projects inside a folder such as Projects, add it here, one per line: then Projects/Garden counts as Garden.',
				control: { type: 'textarea', key: 'projectFolders', placeholder: 'Projects', rows: 3 },
			},
			{
				name: 'Folders to skip',
				desc: 'Notes in these folders are never tracked. One per line.',
				control: { type: 'textarea', key: 'skipFolders', placeholder: 'Templates', rows: 3 },
			},
			{
				name: 'Folder for its files',
				desc: 'Where the Where I was and Parked notes live. Both move when you close settings.',
				control: {
					type: 'folder',
					key: 'folder',
					defaultValue: DEFAULT_FOLDER,
					placeholder: DEFAULT_FOLDER,
					validate: (value: string) => folderProblem(value, this.app.vault.configDir),
				},
			},
		];
	}

	getControlValue(key: string): unknown {
		return this.owner.store.getSetting(key);
	}

	setControlValue(key: string, value: unknown): void {
		this.owner.store.setSetting(key, value);
	}

	hide(): void {
		super.hide();
		this.owner.applyFolderChange().catch(logError);
	}
}
