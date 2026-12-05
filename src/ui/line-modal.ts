import { Modal, type App } from 'obsidian';

export interface LineModalOptions {
	title: string;
	/** Text to start with, ready to edit. */
	value?: string;
	placeholder?: string;
	/** Called with the text when Enter is pressed. Not called on Escape. */
	onSubmit: (value: string) => void;
}

/** A one-line box: Enter saves, Escape cancels. Your note and cursor stay where they were. */
export class LineModal extends Modal {
	constructor(
		app: App,
		private readonly boxOptions: LineModalOptions,
	) {
		super(app);
		this.shouldRestoreSelection = true;
	}

	onOpen(): void {
		this.setTitle(this.boxOptions.title);
		this.modalEl.addClass('wwi-modal');
		const input = this.contentEl.createEl('input', {
			type: 'text',
			cls: 'wwi-input',
			attr: { 'aria-label': this.boxOptions.title },
		});
		input.value = this.boxOptions.value ?? '';
		if (this.boxOptions.placeholder) input.placeholder = this.boxOptions.placeholder;
		input.addEventListener('keydown', (event) => {
			if (event.key !== 'Enter' || event.isComposing) return;
			event.preventDefault();
			const value = input.value;
			this.close();
			this.boxOptions.onSubmit(value);
		});
		this.contentEl.createDiv({ cls: 'wwi-hint', text: 'Enter to save · Esc to cancel' });
		input.focus();
		input.select();
	}

	onClose(): void {
		this.contentEl.empty();
	}
}
