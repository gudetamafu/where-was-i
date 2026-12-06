import { MarkdownView, type App, type PaneType, type WorkspaceLeaf } from 'obsidian';

export interface OpenOptions {
	/** Open in a new tab, split or window, as with a Ctrl-click. */
	newTab?: PaneType | boolean;
	/** The panel's own tab. In the main area, the note opens in its place. */
	panelLeaf?: WorkspaceLeaf;
	/** Put the cursor back on this line. */
	line?: number;
}

export function isInSidebar(app: App, leaf: WorkspaceLeaf): boolean {
	const root = leaf.getRoot();
	return root === app.workspace.leftSplit || root === app.workspace.rightSplit;
}

/**
 * Opens a note. If it's already open in a tab, that tab comes forward instead of a second copy.
 * In the main area the panel steps aside: the note takes its tab, or the panel closes when
 * the note was already open elsewhere. Returns false if the note no longer exists.
 */
export async function openNote(app: App, path: string, options: OpenOptions = {}): Promise<boolean> {
	const file = app.vault.getFileByPath(path);
	if (!file) return false;
	const { workspace } = app;
	const panel = options.panelLeaf && !isInSidebar(app, options.panelLeaf) ? options.panelLeaf : null;

	if (!options.newTab) {
		const open = findOpenTab(app, path, panel);
		if (open) {
			await workspace.revealLeaf(open);
			workspace.setActiveLeaf(open, { focus: true });
			if (options.line !== undefined) returnToLine(open, options.line);
			panel?.detach();
			return true;
		}
	}

	const leaf = options.newTab ? workspace.getLeaf(options.newTab) : (panel ?? workspace.getLeaf(false));
	await leaf.openFile(file, { active: true });
	if (options.line !== undefined) returnToLine(leaf, options.line);
	return true;
}

function findOpenTab(app: App, path: string, skip: WorkspaceLeaf | null): WorkspaceLeaf | null {
	let found: WorkspaceLeaf | null = null;
	app.workspace.iterateRootLeaves((leaf) => {
		if (found || leaf === skip) return;
		const state = leaf.getViewState();
		if (state.type === 'markdown' && state.state?.file === path) found = leaf;
	});
	return found;
}

/**
 * Puts the cursor at the end of the given line and scrolls it to the middle, or scrolls there in reading view.
 * Reading view goes through the leaf's ephemeral state: Obsidian applies it once the note has rendered,
 * where a direct `applyScroll` straight after opening is lost (checked in Obsidian 1.15.1).
 */
function returnToLine(leaf: WorkspaceLeaf, line: number): void {
	const view = leaf.view;
	if (!(view instanceof MarkdownView)) return;
	const { editor } = view;
	const target = Math.min(Math.max(line, 0), Math.max(editor.lineCount() - 1, 0));
	if (view.getMode() === 'preview') {
		leaf.setEphemeralState({ line: target });
		return;
	}
	const ch = editor.getLine(target).length;
	editor.setCursor({ line: target, ch });
	editor.scrollIntoView({ from: { line: target, ch: 0 }, to: { line: target, ch } }, true);
	editor.focus();
}
