/* ── Obsidian DOM helpers (preview only) ─────────────────────────────────────
   Obsidian augments `HTMLElement` with `createDiv`/`createEl`/`empty`/… at
   runtime, and the plugin's views use those helpers throughout. A plain browser
   has none of them, so the preview installs equivalents before mounting any
   view. This is a faithful re-implementation of the small subset the plugin
   actually uses — not a copy of Obsidian's code.

   Anything not implemented here is a genuine gap: if a view starts using a new
   Obsidian DOM helper, the preview throws instead of rendering something wrong.
   ───────────────────────────────────────────────────────────────────────── */

interface DomElementInfo {
	cls?: string | string[];
	text?: string | DocumentFragment;
	attr?: Record<string, string | number | boolean | null>;
	title?: string;
	parent?: Node;
	value?: string;
	type?: string;
	prepend?: boolean;
	placeholder?: string;
	href?: string;
}

type ElementCallback = (el: HTMLElement) => void;

function applyInfo(el: HTMLElement, info?: DomElementInfo | string): void {
	if (!info) {
		return;
	}
	if (typeof info === 'string') {
		el.className = info;
		return;
	}

	if (info.cls) {
		const classes = Array.isArray(info.cls) ? info.cls : info.cls.split(/\s+/);
		for (const cls of classes) {
			if (cls) {
				el.classList.add(cls);
			}
		}
	}
	if (info.text !== undefined) {
		if (typeof info.text === 'string') {
			el.textContent = info.text;
		} else {
			el.appendChild(info.text);
		}
	}
	if (info.title !== undefined) {
		el.title = info.title;
	}
	if (info.value !== undefined) {
		(el as HTMLInputElement).value = info.value;
	}
	if (info.type !== undefined) {
		(el as HTMLInputElement).type = info.type;
	}
	if (info.placeholder !== undefined) {
		(el as HTMLInputElement).placeholder = info.placeholder;
	}
	if (info.href !== undefined) {
		(el as HTMLAnchorElement).href = info.href;
	}
	if (info.attr) {
		for (const [key, value] of Object.entries(info.attr)) {
			if (value === null || value === false) {
				el.removeAttribute(key);
			} else {
				el.setAttribute(key, String(value));
			}
		}
	}
}

function createChild(
	parent: Node,
	tag: string,
	info?: DomElementInfo | string,
	callback?: ElementCallback,
): HTMLElement {
	const doc = (parent.ownerDocument ?? document) as Document;
	const el = doc.createElement(tag);
	applyInfo(el, info);

	const target = (typeof info === 'object' && info?.parent) || parent;
	if (typeof info === 'object' && info?.prepend) {
		target.insertBefore(el, target.firstChild);
	} else {
		target.appendChild(el);
	}

	callback?.(el);
	return el;
}

/** Methods installed on Element/Node prototypes. Cast once, here, on purpose. */
type Patchable = Record<string, unknown>;

let installed = false;

export function installObsidianDomHelpers(): void {
	if (installed) {
		return;
	}
	installed = true;

	const nodeProto = Node.prototype as unknown as Patchable;
	const elProto = Element.prototype as unknown as Patchable;
	const htmlProto = HTMLElement.prototype as unknown as Patchable;

	nodeProto.createEl = function (this: Node, tag: string, info?: DomElementInfo | string, cb?: ElementCallback) {
		return createChild(this, tag, info, cb);
	};
	nodeProto.createDiv = function (this: Node, info?: DomElementInfo | string, cb?: ElementCallback) {
		return createChild(this, 'div', info, cb);
	};
	nodeProto.createSpan = function (this: Node, info?: DomElementInfo | string, cb?: ElementCallback) {
		return createChild(this, 'span', info, cb);
	};
	nodeProto.appendText = function (this: Node, text: string) {
		this.appendChild((this.ownerDocument ?? document).createTextNode(text));
	};
	nodeProto.empty = function (this: Node) {
		while (this.firstChild) {
			this.removeChild(this.firstChild);
		}
	};
	nodeProto.detach = function (this: Node) {
		(this as ChildNode).remove?.();
	};
	nodeProto.setText = function (this: Node, text: string | DocumentFragment) {
		if (typeof text === 'string') {
			this.textContent = text;
		} else {
			(this as unknown as Patchable).empty && (nodeProto.empty as () => void).call(this);
			this.appendChild(text);
		}
	};

	elProto.addClass = function (this: Element, ...classes: string[]) {
		this.classList.add(...classes.filter(Boolean));
	};
	elProto.addClasses = function (this: Element, classes: string[]) {
		this.classList.add(...classes.filter(Boolean));
	};
	elProto.removeClass = function (this: Element, ...classes: string[]) {
		this.classList.remove(...classes.filter(Boolean));
	};
	elProto.removeClasses = function (this: Element, classes: string[]) {
		this.classList.remove(...classes.filter(Boolean));
	};
	elProto.toggleClass = function (this: Element, classes: string | string[], value: boolean) {
		for (const cls of Array.isArray(classes) ? classes : [classes]) {
			this.classList.toggle(cls, value);
		}
	};
	elProto.hasClass = function (this: Element, cls: string) {
		return this.classList.contains(cls);
	};
	elProto.setAttr = function (this: Element, key: string, value: string | number | boolean | null) {
		if (value === null || value === false) {
			this.removeAttribute(key);
		} else {
			this.setAttribute(key, String(value));
		}
	};
	elProto.setAttrs = function (this: Element, attrs: Record<string, string | number | boolean | null>) {
		for (const [key, value] of Object.entries(attrs)) {
			(elProto.setAttr as (k: string, v: unknown) => void).call(this, key, value);
		}
	};
	elProto.getText = function (this: Element) {
		return this.textContent ?? '';
	};
	elProto.find = function (this: Element, selector: string) {
		return this.querySelector(selector);
	};
	elProto.findAll = function (this: Element, selector: string) {
		return Array.from(this.querySelectorAll(selector));
	};

	htmlProto.hide = function (this: HTMLElement) {
		this.style.display = 'none';
	};
	htmlProto.show = function (this: HTMLElement) {
		this.style.removeProperty('display');
	};
	htmlProto.setCssStyles = function (this: HTMLElement, styles: Partial<CSSStyleDeclaration>) {
		Object.assign(this.style, styles);
	};
	htmlProto.onClickEvent = function (this: HTMLElement, listener: (evt: MouseEvent) => unknown) {
		this.addEventListener('click', listener);
	};

	// `activeDocument` / `activeWindow` are Obsidian globals (multi-window support).
	// The plugin's theme code reads them, so point them at the preview document.
	const globals = globalThis as unknown as Patchable;
	globals.activeDocument = document;
	globals.activeWindow = window;

	// Obsidian's cross-window-safe instanceof helper, used by src/domUtils.ts.
	(window as unknown as Patchable).instanceOf = (value: unknown, ctor: Function) => value instanceof ctor;
}

installObsidianDomHelpers();
