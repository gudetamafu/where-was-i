/**
 * Test setup: a fixed time zone, and the DOM helpers Obsidian adds to every element
 * (createEl, createDiv, setText, addClass and friends).
 */
process.env.TZ = 'UTC';

type ElInfo = {
	cls?: string | string[];
	text?: string;
	attr?: Record<string, string | number | boolean | null>;
	title?: string;
	type?: string;
	value?: string;
	placeholder?: string;
};

function applyInfo(el: HTMLElement, info?: ElInfo | string): void {
	if (info === undefined) return;
	if (typeof info === 'string') {
		el.className = info;
		return;
	}
	if (info.cls) el.className = Array.isArray(info.cls) ? info.cls.join(' ') : info.cls;
	if (info.text !== undefined) el.textContent = info.text;
	if (info.title !== undefined) el.title = info.title;
	if (info.type !== undefined) el.setAttribute('type', info.type);
	if (info.value !== undefined) (el as HTMLInputElement).value = info.value;
	if (info.placeholder !== undefined) el.setAttribute('placeholder', info.placeholder);
	for (const [key, value] of Object.entries(info.attr ?? {})) {
		if (value === null || value === false) el.removeAttribute(key);
		else el.setAttribute(key, String(value));
	}
}

const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
const fragmentProto = DocumentFragment.prototype as unknown as Record<string, unknown>;

function createEl(this: Node, tag: string, info?: ElInfo | string, callback?: (el: HTMLElement) => void): HTMLElement {
	const el = document.createElement(tag);
	applyInfo(el, info);
	this.appendChild(el);
	callback?.(el);
	return el;
}

for (const target of [proto, fragmentProto]) {
	target.createEl = createEl;
	target.createDiv = function (this: Node, info?: ElInfo | string, callback?: (el: HTMLElement) => void) {
		return createEl.call(this, 'div', info, callback);
	};
	target.createSpan = function (this: Node, info?: ElInfo | string, callback?: (el: HTMLElement) => void) {
		return createEl.call(this, 'span', info, callback);
	};
	target.empty = function (this: Node) {
		while (this.firstChild) this.removeChild(this.firstChild);
	};
}

proto.setText = function (this: HTMLElement, text: string) {
	this.textContent = text;
};
proto.getText = function (this: HTMLElement) {
	return this.textContent ?? '';
};
proto.addClass = function (this: HTMLElement, ...classes: string[]) {
	this.classList.add(...classes);
};
proto.removeClass = function (this: HTMLElement, ...classes: string[]) {
	this.classList.remove(...classes);
};
proto.hasClass = function (this: HTMLElement, cls: string) {
	return this.classList.contains(cls);
};
proto.toggleClass = function (this: HTMLElement, cls: string, value: boolean) {
	this.classList.toggle(cls, value);
};
proto.setAttr = function (this: HTMLElement, name: string, value: string | number | boolean | null) {
	if (value === null) this.removeAttribute(name);
	else this.setAttribute(name, String(value));
};
proto.isShown = function (this: HTMLElement) {
	return this.isConnected;
};

const globals = globalThis as unknown as Record<string, unknown>;
globals.activeDocument = document;
globals.activeWindow = window;
