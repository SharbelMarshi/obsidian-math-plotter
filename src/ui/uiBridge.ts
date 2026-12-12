/* ── UI bridge ───────────────────────────────────────────────────────────────
   Thin indirection over the Obsidian UI primitives the shared views need
   (`Notice`, `Menu`, MathJax via `renderMath`). The plugin entry point installs
   the real bridge during `onload`; the browser preview installs a mock one.
   Keeping the reusable views free of direct `obsidian` imports is what lets
   them render outside a vault.
   ───────────────────────────────────────────────────────────────────────── */

export interface UiMenuItem {
	title: string;
	checked?: boolean;
	onClick: () => void;
}

export interface UiBridge {
	showNotice(message: string): void;
	showMenu(event: MouseEvent, items: UiMenuItem[]): void;
	/** Typeset LaTeX (Obsidian's MathJax). Returns null when math rendering is unavailable. */
	renderMath?(latex: string, display: boolean): HTMLElement | null;
	/** Flush pending MathJax work (stylesheets) after a batch of renderMath calls. */
	finishRenderMath?(): void;
	/** Read a text file from the vault (path or link name). Null when it doesn't exist. */
	readVaultText?(path: string): Promise<string | null>;
	/** A version stamp (path + mtime) for a vault file, or null when unknown. */
	vaultFileVersion?(path: string): string | null;
	/** Let the user pick a vault file with one of these extensions; null when cancelled. */
	pickVaultFile?(extensions: string[], placeholder: string): Promise<string | null>;
}

/** Used until a host installs its own bridge — never silently swallows an action. */
const consoleBridge: UiBridge = {
	showNotice(message) {
		console.info('[Math Plotter] notice:', message);
	},
	showMenu(_event, items) {
		console.info('[Math Plotter] menu:', items.map(item => item.title).join(', '));
	},
};

let activeBridge: UiBridge = consoleBridge;
let finishScheduled = false;

export function setUiBridge(bridge: UiBridge): void {
	activeBridge = bridge;
}

/** Read a vault text file through the host; null when there is no file or no vault. */
export async function readVaultText(path: string): Promise<string | null> {
	return activeBridge.readVaultText ? activeBridge.readVaultText(path) : null;
}

/** Whether the host can show a vault file picker. */
export function canPickVaultFile(): boolean {
	return Boolean(activeBridge.pickVaultFile);
}

export async function pickVaultFile(extensions: string[], placeholder: string): Promise<string | null> {
	return activeBridge.pickVaultFile ? activeBridge.pickVaultFile(extensions, placeholder) : null;
}

export function vaultFileVersion(path: string): string | null {
	return activeBridge.vaultFileVersion?.(path) ?? null;
}

export function showNotice(message: string): void {
	activeBridge.showNotice(message);
}

export function showMenu(event: MouseEvent, items: UiMenuItem[]): void {
	activeBridge.showMenu(event, items);
}

/**
 * Replace `el`'s content with typeset math, or with `fallback` text when no
 * math renderer is available or the LaTeX is rejected.
 */
export function renderMathInto(el: HTMLElement, latex: string, fallback: string, display = false): void {
	el.empty();
	let rendered: HTMLElement | null = null;
	try {
		rendered = activeBridge.renderMath?.(latex, display) ?? null;
	} catch {
		rendered = null;
	}
	if (!rendered) {
		el.addClass('mathgraph-math-fallback');
		el.setText(fallback);
		return;
	}
	el.removeClass('mathgraph-math-fallback');
	el.appendChild(rendered);
	if (!finishScheduled) {
		finishScheduled = true;
		queueMicrotask(() => {
			finishScheduled = false;
			try {
				activeBridge.finishRenderMath?.();
			} catch {
				// styles will be applied on the next batch
			}
		});
	}
}
