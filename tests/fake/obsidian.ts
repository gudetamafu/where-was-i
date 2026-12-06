/**
 * An in-memory stand-in for the parts of Obsidian's API this plugin uses, following
 * the documented behaviour in obsidian.d.ts. It lets the real plugin code run in a
 * test DOM. It is not Obsidian: behaviour the docs don't pin down (deferred tabs,
 * focus, exact event timing at startup) still needs a check in the real app.
 */

/** Any handler. Called with whatever the event carries. */
type Callback = (...args: never[]) => unknown;

export interface EventRef {
	name: string;
	callback: Callback;
	events: Events;
}

export class Events {
	private handlers = new Map<string, Set<Callback>>();

	on(name: string, callback: Callback): EventRef {
		if (!this.handlers.has(name)) this.handlers.set(name, new Set());
		this.handlers.get(name)!.add(callback);
		return { name, callback, events: this };
	}

	offref(ref: EventRef): void {
		this.handlers.get(ref.name)?.delete(ref.callback);
	}

	trigger(name: string, ...args: unknown[]): void {
		for (const callback of [...(this.handlers.get(name) ?? [])]) (callback as (...data: unknown[]) => unknown)(...args);
	}

	listenerCount(name: string): number {
		return this.handlers.get(name)?.size ?? 0;
	}
}

/* ---------- Notices, menus, icons, keys ---------- */

export const fake = {
	notices: [] as string[],
	lastMenu: null as Menu | null,
};

export class Notice {
	constructor(message: string | DocumentFragment) {
		fake.notices.push(typeof message === 'string' ? message : (message.textContent ?? ''));
	}
	setMessage(): this {
		return this;
	}
	hide(): void {}
}

export class MenuItem {
	title = '';
	icon = '';
	callback: () => void = () => {};
	setTitle(title: string): this {
		this.title = title;
		return this;
	}
	setIcon(icon: string): this {
		this.icon = icon;
		return this;
	}
	setSection(): this {
		return this;
	}
	setWarning(): this {
		return this;
	}
	onClick(callback: () => void): this {
		this.callback = callback;
		return this;
	}
}

export class Menu {
	items: MenuItem[] = [];
	addItem(build: (item: MenuItem) => void): this {
		const item = new MenuItem();
		build(item);
		this.items.push(item);
		return this;
	}
	addSeparator(): this {
		return this;
	}
	showAtMouseEvent(): this {
		fake.lastMenu = this;
		return this;
	}
	hide(): this {
		return this;
	}
	item(title: string): MenuItem {
		const found = this.items.find((item) => item.title === title);
		if (!found) throw new Error(`No menu item "${title}"`);
		return found;
	}
}

export function setIcon(el: HTMLElement, icon: string): void {
	el.empty();
	el.dataset.icon = icon;
}

export class Keymap {
	static isModEvent(event?: { ctrlKey?: boolean; metaKey?: boolean; altKey?: boolean; shiftKey?: boolean } | null) {
		if (!event || !(event.ctrlKey || event.metaKey)) return false;
		if (event.altKey) return event.shiftKey ? 'window' : 'split';
		return 'tab';
	}
}

/** Where the plugin runs. Tests can switch it to mobile. */
export const Platform = {
	isDesktop: true,
	isDesktopApp: true,
	isMobile: false,
	isMobileApp: false,
};

export function normalizePath(path: string): string {
	const clean = path
		.replace(/[\u00A0\u202F]/g, ' ')
		.replace(/[\\/]+/g, '/')
		.replace(/^\/+|\/+$/g, '');
	return clean === '' ? '/' : clean;
}

/* ---------- Files and the vault ---------- */

export class TAbstractFile {
	vault!: Vault;
	path = '';
	name = '';
	parent: TFolder | null = null;
	setPath(path: string): void {
		this.path = path;
		this.name = path.slice(path.lastIndexOf('/') + 1);
	}
}

export class TFile extends TAbstractFile {
	basename = '';
	extension = '';
	stat = { ctime: 0, mtime: 0, size: 0 };
	setPath(path: string): void {
		super.setPath(path);
		const dot = this.name.lastIndexOf('.');
		this.basename = dot === -1 ? this.name : this.name.slice(0, dot);
		this.extension = dot === -1 ? '' : this.name.slice(dot + 1);
	}
}

export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];
}

export class Vault extends Events {
	configDir = '.obsidian';
	private byPath = new Map<string, TAbstractFile>();
	private contents = new WeakMap<TFile, string>();

	constructor(files: Record<string, string>) {
		super();
		for (const [path, content] of Object.entries(files)) this.seed(path, content);
	}

	getName(): string {
		return 'Test vault';
	}

	getFileByPath(path: string): TFile | null {
		const found = this.byPath.get(path);
		return found instanceof TFile ? found : null;
	}

	getFolderByPath(path: string): TFolder | null {
		const found = this.byPath.get(path);
		return found instanceof TFolder ? found : null;
	}

	getAbstractFileByPath(path: string): TAbstractFile | null {
		return this.byPath.get(path) ?? null;
	}

	getMarkdownFiles(): TFile[] {
		return [...this.byPath.values()].filter((f): f is TFile => f instanceof TFile && f.extension === 'md');
	}

	async create(path: string, data: string): Promise<TFile> {
		if (this.byPath.has(path)) throw new Error(`File already exists: ${path}`);
		this.requireParent(path);
		const file = this.addFile(path, data);
		this.trigger('create', file);
		return file;
	}

	async createFolder(path: string): Promise<TFolder> {
		if (this.byPath.has(path)) throw new Error(`Folder already exists: ${path}`);
		this.requireParent(path);
		const folder = this.addFolder(path);
		this.trigger('create', folder);
		return folder;
	}

	async read(file: TFile): Promise<string> {
		return this.textOf(file);
	}

	async cachedRead(file: TFile): Promise<string> {
		return this.textOf(file);
	}

	async process(file: TFile, fn: (data: string) => string): Promise<string> {
		const next = fn(this.textOf(file));
		this.contents.set(file, next);
		this.trigger('modify', file);
		return next;
	}

	/** Test helper: someone edits a file. */
	async modify(file: TFile, data: string): Promise<void> {
		this.contents.set(file, data);
		this.trigger('modify', file);
	}

	async rename(file: TAbstractFile, newPath: string): Promise<void> {
		if (this.byPath.has(newPath)) throw new Error(`Destination exists: ${newPath}`);
		this.requireParent(newPath);
		const moves: Array<[TAbstractFile, string]> = [];
		for (const [path, item] of this.byPath) {
			if (path === file.path || path.startsWith(`${file.path}/`)) moves.push([item, path]);
		}
		for (const [, oldPath] of moves) this.byPath.delete(oldPath);
		const oldRoot = file.path;
		for (const [item, oldPath] of moves) {
			item.setPath(newPath + oldPath.slice(oldRoot.length));
			this.byPath.set(item.path, item);
		}
		// Obsidian reports the folder, then each thing inside it.
		for (const [item, oldPath] of moves) this.trigger('rename', item, oldPath);
	}

	async delete(file: TAbstractFile): Promise<void> {
		const doomed = [...this.byPath.entries()]
			.filter(([path]) => path === file.path || path.startsWith(`${file.path}/`))
			.sort(([a], [b]) => b.length - a.length);
		for (const [path, item] of doomed) {
			this.byPath.delete(path);
			this.trigger('delete', item);
		}
	}

	/* Test helpers */

	text(path: string): string | null {
		const file = this.getFileByPath(path);
		return file ? this.textOf(file) : null;
	}

	snapshot(): Record<string, string> {
		const out: Record<string, string> = {};
		for (const [path, item] of this.byPath) if (item instanceof TFile) out[path] = this.textOf(item);
		return out;
	}

	textOf(file: TFile): string {
		return this.contents.get(file) ?? '';
	}

	private seed(path: string, content: string): void {
		const parts = path.split('/');
		for (let i = 1; i < parts.length; i++) {
			const folder = parts.slice(0, i).join('/');
			if (!this.byPath.has(folder)) this.addFolder(folder);
		}
		this.addFile(path, content);
	}

	private addFile(path: string, content: string): TFile {
		const file = new TFile();
		file.vault = this;
		file.setPath(path);
		this.byPath.set(path, file);
		this.contents.set(file, content);
		return file;
	}

	private addFolder(path: string): TFolder {
		const folder = new TFolder();
		folder.vault = this;
		folder.setPath(path);
		this.byPath.set(path, folder);
		return folder;
	}

	private requireParent(path: string): void {
		const slash = path.lastIndexOf('/');
		if (slash === -1) return;
		if (!(this.byPath.get(path.slice(0, slash)) instanceof TFolder)) throw new Error(`Folder does not exist: ${path}`);
	}
}

export class FileManager {
	constructor(private readonly app: App) {}

	/** Wikilinks, shortest path when possible: Obsidian's default link style. */
	generateMarkdownLink(file: TFile, _sourcePath: string, subpath = '', alias?: string): string {
		const unique = this.app.vault.getMarkdownFiles().filter((f) => f.basename === file.basename).length === 1;
		const target = unique ? file.basename : file.path.replace(/\.md$/, '');
		return `[[${target}${subpath}${alias ? `|${alias}` : ''}]]`;
	}

	async renameFile(file: TAbstractFile, newPath: string): Promise<void> {
		await this.app.vault.rename(file, newPath);
	}
}

export class MetadataCache extends Events {
	constructor(private readonly vault: Vault) {
		super();
	}

	getFileCache(file: TFile) {
		const headings = this.vault
			.textOf(file)
			.split('\n')
			.map((text, line) => ({ text, line }))
			.filter(({ text }) => /^#{1,6} /.test(text))
			.map(({ text, line }) => ({
				heading: text.replace(/^#{1,6} /, '').trim(),
				level: text.indexOf(' '),
				position: { start: { line, col: 0, offset: 0 }, end: { line, col: text.length, offset: 0 } },
			}));
		return { headings };
	}

	/** Resolves a wikilink target, as clicking the link would. */
	getFirstLinkpathDest(linkpath: string): TFile | null {
		const target = linkpath.split('#')[0]!;
		return (
			this.vault.getFileByPath(`${target}.md`) ??
			this.vault.getMarkdownFiles().find((file) => file.basename === target) ??
			null
		);
	}
}

/* ---------- Views and the workspace ---------- */

export class Component {
	private cleanups: Array<() => void> = [];
	register(callback: () => void): void {
		this.cleanups.push(callback);
	}
	registerEvent(ref: EventRef): void {
		this.register(() => ref.events.offref(ref));
	}
	registerDomEvent(el: EventTarget, type: string, callback: EventListener): void {
		el.addEventListener(type, callback);
		this.register(() => el.removeEventListener(type, callback));
	}
	registerInterval(id: number): number {
		this.register(() => window.clearInterval(id));
		return id;
	}
	onload(): void | Promise<void> {}
	onunload(): void {}
	unload(): void {
		for (const cleanup of this.cleanups.reverse()) cleanup();
		this.cleanups = [];
		this.onunload();
	}
}

export abstract class View extends Component {
	app: App;
	leaf: WorkspaceLeaf;
	containerEl: HTMLElement;
	navigation = false;
	icon = '';

	constructor(leaf: WorkspaceLeaf) {
		super();
		this.leaf = leaf;
		this.app = leaf.app;
		this.containerEl = document.createElement('div');
		this.containerEl.className = 'workspace-leaf-content';
	}

	abstract getViewType(): string;
	abstract getDisplayText(): string;
	getIcon(): string {
		return this.icon;
	}
	getState(): Record<string, unknown> {
		return {};
	}
	/**
	 * Obsidian's own step, run by the leaf: attach the view, then call onOpen.
	 * A plugin view that defines its own `open` replaces this, and the view never draws.
	 */
	async open(parentEl: HTMLElement): Promise<void> {
		parentEl.appendChild(this.containerEl);
		await this.onOpen();
	}
	/** Obsidian's own step, run by the leaf: call onClose, then detach the view. */
	async close(): Promise<void> {
		await this.onClose();
		this.containerEl.remove();
	}
	async onOpen(): Promise<void> {}
	async onClose(): Promise<void> {}
}

export abstract class ItemView extends View {
	contentEl: HTMLElement;
	constructor(leaf: WorkspaceLeaf) {
		super(leaf);
		this.containerEl.createDiv({ cls: 'view-header' });
		this.contentEl = this.containerEl.createDiv({ cls: 'view-content' });
	}
}

class EmptyView extends ItemView {
	navigation = true;
	getViewType(): string {
		return 'empty';
	}
	getDisplayText(): string {
		return 'New tab';
	}
}

export class Editor {
	cursor = { line: 0, ch: 0 };
	focused = false;
	scrolledTo: { line: number; center?: boolean } | null = null;
	constructor(private readonly text: string) {}
	lineCount(): number {
		return this.text.split('\n').length;
	}
	getLine(line: number): string {
		return this.text.split('\n')[line] ?? '';
	}
	getCursor(): { line: number; ch: number } {
		return { ...this.cursor };
	}
	setCursor(pos: { line: number; ch: number } | number, ch?: number): void {
		this.cursor = typeof pos === 'number' ? { line: pos, ch: ch ?? 0 } : { ...pos };
	}
	scrollIntoView(range: { from: { line: number } }, center?: boolean): void {
		this.scrolledTo = { line: range.from.line, center };
	}
	focus(): void {
		this.focused = true;
	}
}

export class MarkdownView extends ItemView {
	file: TFile;
	editor: Editor;
	mode: 'source' | 'preview';
	scroll = 0;
	/** The line last set through the leaf's ephemeral state. */
	ephemeralLine: number | null = null;
	currentMode = {
		applyScroll: (scroll: number) => {
			this.scroll = scroll;
		},
		getScroll: () => this.scroll,
	};
	navigation = true;

	constructor(leaf: WorkspaceLeaf, file: TFile) {
		super(leaf);
		this.file = file;
		this.editor = new Editor(leaf.app.vault.textOf(file));
		this.mode = leaf.app.workspace.newNoteMode;
	}
	getViewType(): string {
		return 'markdown';
	}
	/**
	 * Obsidian scrolls a note to `line` given in its ephemeral state, in reading view too, once
	 * the note has rendered. Seen in Obsidian 1.15.1: `currentMode.applyScroll` straight after
	 * opening a note in reading view was lost, while this landed on the line.
	 */
	setEphemeralState(state: { line?: number }): void {
		if (typeof state.line !== 'number') return;
		this.ephemeralLine = state.line;
		this.scroll = state.line;
	}
	getDisplayText(): string {
		return this.file.basename;
	}
	getMode(): 'source' | 'preview' {
		return this.mode;
	}
	getState(): Record<string, unknown> {
		return { file: this.file.path, mode: this.mode };
	}
}

export class WorkspaceItem {}
export class WorkspaceSplit extends WorkspaceItem {}

type Area = 'main' | 'left' | 'right';

export class WorkspaceLeaf extends Events {
	app: App;
	view: View;
	area: Area;
	lastActive = 0;
	revealed = false;
	/** Attached to the page, as in Obsidian, so focus works. */
	containerEl: HTMLElement;

	constructor(app: App, area: Area) {
		super();
		this.app = app;
		this.area = area;
		this.containerEl = app.workspace.containerEl.createDiv({ cls: 'workspace-leaf' });
		this.view = new EmptyView(this);
		void this.view.open(this.containerEl);
	}

	getRoot(): WorkspaceItem {
		const { workspace } = this.app;
		return this.area === 'main' ? workspace.rootSplit : this.area === 'left' ? workspace.leftSplit : workspace.rightSplit;
	}

	get isDeferred(): boolean {
		return false;
	}

	async loadIfDeferred(): Promise<void> {}

	async setViewState(state: { type: string; active?: boolean; state?: Record<string, unknown> }): Promise<void> {
		const { workspace, vault } = this.app;
		if (state.type === 'markdown') {
			const file = vault.getFileByPath(String(state.state?.file));
			if (!file) throw new Error('No such file');
			await this.replaceView(new MarkdownView(this, file));
		} else {
			await this.replaceView(workspace.makeView(state.type, this));
		}
		if (state.active) workspace.setActiveLeaf(this);
	}

	getViewState(): { type: string; state: Record<string, unknown> } {
		return { type: this.view.getViewType(), state: this.view.getState() };
	}

	setEphemeralState(state: { line?: number }): void {
		if (this.view instanceof MarkdownView) this.view.setEphemeralState(state);
	}

	async openFile(file: TFile, openState?: { active?: boolean }): Promise<void> {
		await this.replaceView(new MarkdownView(this, file));
		const { workspace } = this.app;
		if (openState?.active || workspace.activeLeaf === this) workspace.activate(this);
	}

	detach(): void {
		void this.view.close();
		this.view.unload();
		this.containerEl.remove();
		this.app.workspace.removeLeaf(this);
	}

	private async replaceView(view: View): Promise<void> {
		const old = this.view;
		await old.close();
		old.unload();
		this.view = view;
		await view.open(this.containerEl);
	}
}

export class Tasks {
	private promises: Array<Promise<unknown>> = [];
	add(callback: () => Promise<unknown>): void {
		this.promises.push(callback());
	}
	addPromise(promise: Promise<unknown>): void {
		this.promises.push(promise);
	}
	isEmpty(): boolean {
		return this.promises.length === 0;
	}
	promise(): Promise<unknown> {
		return Promise.all(this.promises);
	}
}

export class Workspace extends Events {
	rootSplit = new WorkspaceSplit();
	leftSplit = new WorkspaceSplit();
	rightSplit = new WorkspaceSplit();
	layoutReady = false;
	/** Obsidian's "Default view for new tabs": editing or reading. */
	newNoteMode: 'source' | 'preview' = 'source';
	leaves: WorkspaceLeaf[] = [];
	activeLeaf: WorkspaceLeaf | null = null;
	containerEl: HTMLElement;
	private ready: Array<() => void> = [];
	private factories = new Map<string, (leaf: WorkspaceLeaf) => View>();
	private clock = 0;

	constructor(private readonly app: App) {
		super();
		this.containerEl = document.body.createDiv({ cls: 'workspace' });
	}

	onLayoutReady(callback: () => void): void {
		if (this.layoutReady) callback();
		else this.ready.push(callback);
	}

	/** Test helper: Obsidian finished restoring the last session. */
	finishLayout(): void {
		this.layoutReady = true;
		const callbacks = this.ready;
		this.ready = [];
		for (const callback of callbacks) callback();
	}

	registerViewFactory(type: string, factory: (leaf: WorkspaceLeaf) => View): void {
		this.factories.set(type, factory);
	}

	unregisterViewFactory(type: string): void {
		this.factories.delete(type);
	}

	makeView(type: string, leaf: WorkspaceLeaf): View {
		if (type === 'empty') return new EmptyView(leaf);
		const factory = this.factories.get(type);
		if (!factory) throw new Error(`No view registered for ${type}`);
		return factory(leaf);
	}

	createLeaf(area: Area = 'main'): WorkspaceLeaf {
		const leaf = new WorkspaceLeaf(this.app, area);
		this.leaves.push(leaf);
		return leaf;
	}

	getLeavesOfType(type: string): WorkspaceLeaf[] {
		return this.leaves.filter((leaf) => leaf.view.getViewType() === type);
	}

	/** false: the active main-area tab if it can be navigated, else the most recent one, else a new tab. */
	getLeaf(newLeaf?: boolean | 'tab' | 'split' | 'window'): WorkspaceLeaf {
		if (newLeaf) return this.createLeaf('main');
		const usable = (leaf: WorkspaceLeaf | null): leaf is WorkspaceLeaf =>
			!!leaf && leaf.area === 'main' && leaf.view.navigation;
		if (usable(this.activeLeaf)) return this.activeLeaf;
		const recent = this.leaves.filter(usable).sort((a, b) => b.lastActive - a.lastActive)[0];
		return recent ?? this.createLeaf('main');
	}

	async revealLeaf(leaf: WorkspaceLeaf): Promise<void> {
		leaf.revealed = true;
	}

	setActiveLeaf(leaf: WorkspaceLeaf, _params?: { focus?: boolean }): void {
		if (this.activeLeaf === leaf) return;
		this.activate(leaf);
	}

	/** Makes a leaf active and reports the open file, as switching tabs does. */
	activate(leaf: WorkspaceLeaf): void {
		this.activeLeaf = leaf;
		leaf.lastActive = ++this.clock;
		this.trigger('active-leaf-change', leaf);
		if (leaf.view instanceof MarkdownView) this.trigger('file-open', leaf.view.file);
	}

	iterateRootLeaves(callback: (leaf: WorkspaceLeaf) => void): void {
		for (const leaf of this.leaves.filter((l) => l.area === 'main')) callback(leaf);
	}

	/** The file in the active view, or else the most recently active file. */
	getActiveFile(): TFile | null {
		const recent = this.leaves
			.filter((leaf) => leaf.view instanceof MarkdownView)
			.sort((a, b) => b.lastActive - a.lastActive)[0];
		return recent?.view instanceof MarkdownView ? recent.view.file : null;
	}

	getActiveViewOfType<T>(type: abstract new (...args: never[]) => T): T | null {
		const view = this.activeLeaf?.view;
		return view instanceof type ? view : null;
	}

	removeLeaf(leaf: WorkspaceLeaf): void {
		this.leaves = this.leaves.filter((l) => l !== leaf);
		if (this.activeLeaf !== leaf) return;
		this.activeLeaf = null;
		const next = this.leaves.filter((l) => l.area === 'main').sort((a, b) => b.lastActive - a.lastActive)[0];
		if (next) this.activate(next);
	}

	/** Test helper: Obsidian is quitting. Waits for the tasks plugins added. */
	async quit(): Promise<void> {
		const tasks = new Tasks();
		this.trigger('quit', tasks);
		await tasks.promise();
	}
}

/* ---------- The app and plugins ---------- */

export interface Command {
	id: string;
	name: string;
	callback?: () => unknown;
	hotkeys?: unknown[];
}

export class App {
	vault: Vault;
	workspace: Workspace;
	fileManager: FileManager;
	metadataCache: MetadataCache;
	/* Test bookkeeping, not part of Obsidian's App. */
	pluginData = new Map<string, unknown>();
	saveCount = 0;
	registered = {
		commands: new Map<string, Command>(),
		ribbon: [] as Array<{ icon: string; title: string; callback: (event: MouseEvent) => void }>,
		settingTabs: [] as PluginSettingTab[],
		cli: new Map<string, { description: string; flags: unknown; handler: (params: Record<string, string>) => unknown }>(),
		hoverSources: new Map<string, unknown>(),
	};

	constructor(files: Record<string, string>) {
		this.vault = new Vault(files);
		this.workspace = new Workspace(this);
		this.fileManager = new FileManager(this);
		this.metadataCache = new MetadataCache(this.vault);
	}
}

export interface PluginManifest {
	id: string;
	name: string;
	version: string;
	minAppVersion: string;
	description: string;
	author: string;
	isDesktopOnly?: boolean;
}

export class Plugin extends Component {
	app: App;
	manifest: PluginManifest;

	constructor(app: App, manifest: PluginManifest) {
		super();
		this.app = app;
		this.manifest = manifest;
	}

	async loadData(): Promise<unknown> {
		const data = this.app.pluginData.get(this.manifest.id);
		return data === undefined ? null : structuredClone(data);
	}

	async saveData(data: unknown): Promise<void> {
		this.app.pluginData.set(this.manifest.id, structuredClone(data));
		this.app.saveCount += 1;
	}

	registerView(type: string, factory: (leaf: WorkspaceLeaf) => View): void {
		this.app.workspace.registerViewFactory(type, factory);
		this.register(() => this.app.workspace.unregisterViewFactory(type));
	}

	registerHoverLinkSource(id: string, info: unknown): void {
		this.app.registered.hoverSources.set(id, info);
	}

	addRibbonIcon(icon: string, title: string, callback: (event: MouseEvent) => void): HTMLElement {
		this.app.registered.ribbon.push({ icon, title, callback });
		return document.createElement('div');
	}

	addCommand(command: Command): Command {
		this.app.registered.commands.set(command.id, command);
		this.register(() => this.app.registered.commands.delete(command.id));
		return command;
	}

	addSettingTab(tab: PluginSettingTab): void {
		this.app.registered.settingTabs.push(tab);
		this.register(() => {
			this.app.registered.settingTabs = this.app.registered.settingTabs.filter((item) => item !== tab);
		});
	}

	registerCliHandler(
		command: string,
		description: string,
		flags: unknown,
		handler: (params: Record<string, string>) => unknown,
	): void {
		if (this.app.registered.cli.has(command)) throw new Error(`CLI command ${command} is taken`);
		this.app.registered.cli.set(command, { description, flags, handler });
		this.register(() => this.app.registered.cli.delete(command));
	}

	onUserEnable(): void {}
}

export class PluginSettingTab {
	app: App;
	plugin: Plugin;
	containerEl = document.createElement('div');
	constructor(app: App, plugin: Plugin) {
		this.app = app;
		this.plugin = plugin;
	}
	getSettingDefinitions(): unknown[] {
		return [];
	}
	getControlValue(_key: string): unknown {
		return undefined;
	}
	setControlValue(_key: string, _value: unknown): void | Promise<void> {}
	display(): void {}
	hide(): void {}
	update(): void {}
}

export class Modal {
	app: App;
	containerEl: HTMLElement;
	modalEl: HTMLElement;
	titleEl: HTMLElement;
	contentEl: HTMLElement;
	shouldRestoreSelection = false;
	static open: Modal[] = [];

	constructor(app: App) {
		this.app = app;
		this.containerEl = document.createElement('div');
		this.containerEl.className = 'modal-container';
		this.modalEl = this.containerEl.createDiv({ cls: 'modal' });
		this.titleEl = this.modalEl.createDiv({ cls: 'modal-title' });
		this.contentEl = this.modalEl.createDiv({ cls: 'modal-content' });
		this.containerEl.addEventListener('keydown', (event) => {
			if (event.key === 'Escape') this.close();
		});
	}

	open(): void {
		document.body.appendChild(this.containerEl);
		Modal.open.push(this);
		void this.onOpen();
	}

	close(): void {
		if (!Modal.open.includes(this)) return;
		Modal.open = Modal.open.filter((modal) => modal !== this);
		this.containerEl.remove();
		this.onClose();
	}

	setTitle(title: string): this {
		this.titleEl.setText(title);
		return this;
	}

	onOpen(): void | Promise<void> {}
	onClose(): void {}
}
