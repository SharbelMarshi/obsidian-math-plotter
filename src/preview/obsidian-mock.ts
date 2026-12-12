/* ── `obsidian` module mock (preview only) ───────────────────────────────────
   `vite.preview.config.ts` aliases the `obsidian` package to this file, so the
   few plugin modules that still import Obsidian classes directly — chiefly the
   settings tab — can render in a browser.

   This is deliberately small. Views that were refactored to be runtime-agnostic
   (the graph builder panel, the rendered graph view) do NOT go through here;
   they use `src/uiBridge.ts` instead. Anything vault-backed throws loudly so a
   preview never fakes real behavior.
   ───────────────────────────────────────────────────────────────────────── */

import { showMenu, showNotice, type UiMenuItem } from '../ui/uiBridge';

function obsidianOnly(name: string): never {
	throw new Error(`[preview] ${name} needs the real Obsidian runtime — test this inside Obsidian.`);
}

export class App {
	workspace = {
		containerEl: document.body,
		getActiveViewOfType: (): unknown => null,
	};
	vault = { adapter: {} };
	metadataCache = {};
	fileManager = {};
}

export class Notice {
	constructor(message: string | DocumentFragment) {
		showNotice(typeof message === 'string' ? message : (message.textContent ?? ''));
	}

	setMessage(): this {
		return this;
	}

	hide(): void {
		/* preview notices auto-dismiss */
	}
}

interface MenuItemLike {
	setTitle(title: string): MenuItemLike;
	setIcon(icon: string | null): MenuItemLike;
	setChecked(checked: boolean): MenuItemLike;
	setDisabled(disabled: boolean): MenuItemLike;
	onClick(handler: () => void): MenuItemLike;
}

export class Menu {
	private items: UiMenuItem[] = [];

	addItem(cb: (item: MenuItemLike) => unknown): this {
		const entry: UiMenuItem = { title: '', onClick: () => undefined };
		const item: MenuItemLike = {
			setTitle: title => {
				entry.title = title;
				return item;
			},
			setIcon: () => item,
			setChecked: checked => {
				entry.checked = checked;
				return item;
			},
			setDisabled: () => item,
			onClick: handler => {
				entry.onClick = handler;
				return item;
			},
		};
		cb(item);
		this.items.push(entry);
		return this;
	}

	addSeparator(): this {
		return this;
	}

	showAtMouseEvent(event: MouseEvent): this {
		showMenu(event, this.items);
		return this;
	}
}

/* ── Setting components ──────────────────────────────────────────────────── */

class BaseComponent {
	disabled = false;

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		return this;
	}
}

export class TextComponent extends BaseComponent {
	inputEl: HTMLInputElement;

	constructor(containerEl: HTMLElement) {
		super();
		this.inputEl = containerEl.createEl('input', { type: 'text' }) as HTMLInputElement;
	}

	setPlaceholder(placeholder: string): this {
		this.inputEl.placeholder = placeholder;
		return this;
	}

	setValue(value: string): this {
		this.inputEl.value = value;
		return this;
	}

	getValue(): string {
		return this.inputEl.value;
	}

	onChange(handler: (value: string) => unknown): this {
		this.inputEl.addEventListener('input', () => handler(this.inputEl.value));
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.inputEl.disabled = disabled;
		return super.setDisabled(disabled);
	}
}

export class DropdownComponent extends BaseComponent {
	selectEl: HTMLSelectElement;

	constructor(containerEl: HTMLElement) {
		super();
		this.selectEl = containerEl.createEl('select', { cls: 'dropdown' }) as HTMLSelectElement;
	}

	addOption(value: string, display: string): this {
		this.selectEl.createEl('option', { value, text: display });
		return this;
	}

	setValue(value: string): this {
		this.selectEl.value = value;
		return this;
	}

	getValue(): string {
		return this.selectEl.value;
	}

	onChange(handler: (value: string) => unknown): this {
		this.selectEl.addEventListener('change', () => handler(this.selectEl.value));
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.selectEl.disabled = disabled;
		return super.setDisabled(disabled);
	}
}

export class ToggleComponent extends BaseComponent {
	toggleEl: HTMLElement;
	private value = false;
	private handler: ((value: boolean) => unknown) | null = null;

	constructor(containerEl: HTMLElement) {
		super();
		// Matches Obsidian's markup so the plugin's stylesheet applies unchanged.
		this.toggleEl = containerEl.createDiv({ cls: 'checkbox-container' });
		this.toggleEl.setAttr('role', 'checkbox');
		this.toggleEl.setAttr('tabindex', '0');
		this.toggleEl.addEventListener('click', () => this.setValue(!this.value, true));
		this.toggleEl.addEventListener('keydown', event => {
			if (event.key === ' ' || event.key === 'Enter') {
				event.preventDefault();
				this.setValue(!this.value, true);
			}
		});
	}

	setValue(value: boolean, notify = false): this {
		this.value = value;
		this.toggleEl.toggleClass('is-enabled', value);
		this.toggleEl.setAttr('aria-checked', value ? 'true' : 'false');
		if (notify) {
			this.handler?.(value);
		}
		return this;
	}

	getValue(): boolean {
		return this.value;
	}

	onChange(handler: (value: boolean) => unknown): this {
		this.handler = handler;
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.toggleEl.toggleClass('is-disabled', disabled);
		return super.setDisabled(disabled);
	}
}

export class ButtonComponent extends BaseComponent {
	buttonEl: HTMLButtonElement;

	constructor(containerEl: HTMLElement) {
		super();
		this.buttonEl = containerEl.createEl('button', { type: 'button' }) as HTMLButtonElement;
	}

	setButtonText(text: string): this {
		this.buttonEl.textContent = text;
		return this;
	}

	setCta(): this {
		this.buttonEl.addClass('mod-cta');
		return this;
	}

	setWarning(): this {
		this.buttonEl.addClass('mod-warning');
		return this;
	}

	onClick(handler: (evt: MouseEvent) => unknown): this {
		this.buttonEl.addEventListener('click', evt => handler(evt));
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.buttonEl.disabled = disabled;
		return super.setDisabled(disabled);
	}
}

export class Setting {
	settingEl: HTMLElement;
	infoEl: HTMLElement;
	nameEl: HTMLElement;
	descEl: HTMLElement;
	controlEl: HTMLElement;

	constructor(containerEl: HTMLElement) {
		this.settingEl = containerEl.createDiv({ cls: 'setting-item' });
		this.infoEl = this.settingEl.createDiv({ cls: 'setting-item-info' });
		this.nameEl = this.infoEl.createDiv({ cls: 'setting-item-name' });
		this.descEl = this.infoEl.createDiv({ cls: 'setting-item-description' });
		this.controlEl = this.settingEl.createDiv({ cls: 'setting-item-control' });
	}

	setName(name: string): this {
		this.nameEl.setText(name);
		return this;
	}

	setDesc(desc: string): this {
		this.descEl.setText(desc);
		return this;
	}

	setHeading(): this {
		this.settingEl.addClass('setting-item-heading');
		return this;
	}

	setClass(cls: string): this {
		this.settingEl.addClass(cls);
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.settingEl.toggleClass('is-disabled', disabled);
		return this;
	}

	addText(cb: (component: TextComponent) => unknown): this {
		cb(new TextComponent(this.controlEl));
		return this;
	}

	addDropdown(cb: (component: DropdownComponent) => unknown): this {
		cb(new DropdownComponent(this.controlEl));
		return this;
	}

	addToggle(cb: (component: ToggleComponent) => unknown): this {
		cb(new ToggleComponent(this.controlEl));
		return this;
	}

	addButton(cb: (component: ButtonComponent) => unknown): this {
		cb(new ButtonComponent(this.controlEl));
		return this;
	}
}

export class PluginSettingTab {
	containerEl: HTMLElement = document.createElement('div');

	constructor(public app: App, public plugin: unknown) {}

	display(): void {
		/* overridden by the plugin */
	}

	hide(): void {
		this.containerEl.empty();
	}
}

/* ── Vault-backed APIs: present so imports resolve, loud if actually called ── */

export class Plugin {
	constructor(public app: App) {}
}
export class Modal {
	constructor(public app: App) {
		obsidianOnly('Modal');
	}
}
export class MarkdownView {
	constructor() {
		obsidianOnly('MarkdownView');
	}
}
export class TFile {}
export class TFolder {}
export class Component {}
export class FileSystemAdapter {}
export type Editor = unknown;
export type MarkdownPostProcessorContext = unknown;
export type WorkspaceLeaf = unknown;

/** Obsidian's MathJax hooks — the preview typesets through its UI bridge instead. */
export function renderMath(source: string, _display: boolean): HTMLElement {
	const el = document.createElement('span');
	el.textContent = source;
	return el;
}

export async function finishRenderMath(): Promise<void> {
	/* no-op in the preview */
}
