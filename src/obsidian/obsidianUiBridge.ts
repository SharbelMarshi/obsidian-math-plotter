import { finishRenderMath, FuzzySuggestModal, Menu, Notice, normalizePath, renderMath, TFile, type App } from 'obsidian';
import type { UiBridge, UiMenuItem } from '../ui/uiBridge';

/** Real Obsidian implementation of the shared UI bridge. */
export function createObsidianUiBridge(app: App): UiBridge {
	/** A vault path, or a link-style name ("data.csv") resolved like [[data.csv]]. */
	const resolve = (path: string): TFile | null => {
		const direct = app.vault.getAbstractFileByPath(normalizePath(path.trim()));
		if (direct instanceof TFile) {
			return direct;
		}
		return app.metadataCache.getFirstLinkpathDest(path.trim().replace(/^\[\[|\]\]$/g, ''), '') ?? null;
	};
	return {
		async readVaultText(path: string): Promise<string | null> {
			const file = resolve(path);
			return file ? app.vault.cachedRead(file) : null;
		},
		pickVaultFile(extensions: string[], placeholder: string): Promise<string | null> {
			return new Promise(resolve => {
				new VaultFilePicker(app, extensions, placeholder, resolve).open();
			});
		},
		vaultFileVersion(path: string): string | null {
			const file = resolve(path);
			return file ? `${file.path}@${file.stat.mtime}` : null;
		},
		showNotice(message: string): void {
			new Notice(message);
		},
		showMenu(event: MouseEvent, items: UiMenuItem[]): void {
			const menu = new Menu();
			for (const entry of items) {
				menu.addItem(item => {
					item.setTitle(entry.title);
					if (entry.checked !== undefined) {
						item.setChecked(entry.checked);
					}
					item.onClick(entry.onClick);
				});
			}
			menu.showAtMouseEvent(event);
		},
		renderMath(latex: string, display: boolean): HTMLElement | null {
			const el = renderMath(latex, display);
			// MathJax reports TeX errors inline rather than throwing.
			if (el.querySelector('mjx-merror, [data-mjx-error]')) {
				return null;
			}
			return el;
		},
		finishRenderMath(): void {
			void finishRenderMath();
		},
	};
}

/** Fuzzy search over vault files with the given extensions (data tables for colour cubes). */
class VaultFilePicker extends FuzzySuggestModal<TFile> {
	private chosen = false;

	constructor(
		app: App,
		private readonly extensions: string[],
		placeholder: string,
		private readonly done: (path: string | null) => void,
	) {
		super(app);
		this.setPlaceholder(placeholder);
		this.emptyStateText = `No ${extensions.map(ext => `.${ext}`).join(' / ')} files in this vault.`;
	}

	getItems(): TFile[] {
		const wanted = new Set(this.extensions.map(ext => ext.toLowerCase()));
		return this.app.vault.getFiles()
			.filter(file => wanted.has(file.extension.toLowerCase()))
			.sort((a, b) => b.stat.mtime - a.stat.mtime);
	}

	getItemText(file: TFile): string {
		return file.path;
	}

	onChooseItem(file: TFile): void {
		this.chosen = true;
		this.done(file.path);
	}

	onClose(): void {
		super.onClose();
		// Obsidian closes the modal before calling onChooseItem, so wait a tick before
		// treating the close as a cancel.
		window.setTimeout(() => {
			if (!this.chosen) {
				this.done(null);
			}
		}, 0);
	}
}
