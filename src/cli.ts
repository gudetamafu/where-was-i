import { Platform, type Plugin } from 'obsidian';
import type { Actions } from './actions';
import { logError } from './constants';

/**
 * Adds three commands to the Obsidian command line (desktop, 1.12.7 installer or later):
 *
 *     obsidian where-was-i [format=json]
 *     obsidian where-was-i:next text="..." [project=<name>]
 *     obsidian where-was-i:park text="..."
 *
 * So a terminal, a script or an AI coding agent can read where you were and leave you a next step.
 * The command line only exists in the desktop app, so nothing is registered on mobile.
 */
export function registerCli(plugin: Plugin, actions: Actions): void {
	if (!Platform.isDesktopApp) return;
	try {
		plugin.registerCliHandler(
			'where-was-i',
			'Show where you were: recent projects, their last notes and next steps',
			{ format: { value: 'text|json', description: 'Plain text (the default) or JSON' } },
			(params) => actions.cliStatus(params),
		);
		plugin.registerCliHandler(
			'where-was-i:next',
			'Set the next step for a project',
			{
				text: { value: '<text>', description: 'The next step. text= with nothing after it clears it.', required: true },
				project: { value: '<name>', description: 'Project name or folder. Default: the most recent project' },
			},
			(params) => actions.cliNext(params),
		);
		plugin.registerCliHandler(
			'where-was-i:park',
			'Park a thought in the parked list',
			{ text: { value: '<text>', description: 'The thought to park', required: true } },
			(params) => actions.cliPark(params),
		);
	} catch (error) {
		logError(error);
	}
}
