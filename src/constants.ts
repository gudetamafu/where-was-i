export const VIEW_TYPE = 'where-was-i';
export const ICON = 'history';
export const DISPLAY_NAME = 'Where Was I';

/** Note opens are saved at most this often. Next steps and parked thoughts save at once. */
export const SAVE_DELAY_MS = 30_000;
/** Settings changes wait this long, so typing in a text box doesn't save on every key. */
export const SETTINGS_SAVE_DELAY_MS = 1_000;
/** How often the cursor line of the open note is noted. Memory only; it's saved with the next save. */
export const LINE_POLL_MS = 5_000;
/** Typing in a note counts as being there, noted at most this often per note. */
export const EDIT_THROTTLE_MS = 10_000;
/** A report of the note Obsidian restored at startup, arriving this soon after, isn't a visit. */
export const STARTUP_GRACE_MS = 2_000;
/** How often an open panel refreshes its "3 minutes ago" times. */
export const PANEL_TICK_MS = 60_000;

export function logError(error: unknown): void {
	console.error('Where Was I:', error);
}
