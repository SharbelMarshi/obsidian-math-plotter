/**
 * Preview implementation of `src/uiBridge.ts`: Obsidian's `Notice` becomes a
 * corner toast, `Menu` becomes a small popup menu. Both also land in the
 * preview event console so Obsidian-only actions stay visible.
 */
import { DEMO_FIELD_FILES, demoFieldCsv } from './demoField';

let pickCount = 0;
import type { UiBridge, UiMenuItem } from '../ui/uiBridge';
import { logPreviewEvent } from './previewEvents';

const NOTICE_TIMEOUT_MS = 3200;

function noticeContainer(): HTMLElement {
	const existing = document.querySelector('.preview-notice-container');
	if (existing instanceof HTMLElement) {
		return existing;
	}
	const container = document.createElement('div');
	container.className = 'preview-notice-container';
	document.body.appendChild(container);
	return container;
}

function closeOpenMenus(): void {
	document.querySelectorAll('.preview-menu').forEach(menu => menu.remove());
}

interface MathJaxGlobal {
	tex2chtml?: (latex: string, options: { display: boolean }) => HTMLElement;
	chtmlStylesheet?: () => HTMLElement;
}

function mathJax(): MathJaxGlobal | undefined {
	return (window as unknown as { MathJax?: MathJaxGlobal }).MathJax;
}

function refreshMathStyles(): void {
	const sheet = mathJax()?.chtmlStylesheet?.();
	if (!sheet) {
		return;
	}
	// MathJax inserts per-glyph rules through the CSSOM; re-inserting the node
	// would re-parse it from text and drop them, so only attach it once.
	if (!sheet.isConnected) {
		document.getElementById('MJX-CHTML-styles')?.remove();
		document.head.appendChild(sheet);
	}
}

/** MathJax loads from a CDN after the app boots — render into a placeholder once it is ready. */
function whenMathJaxReady(run: () => void): void {
	let tries = 0;
	const timer = window.setInterval(() => {
		tries++;
		if (mathJax()?.tex2chtml) {
			window.clearInterval(timer);
			run();
			refreshMathStyles();
		} else if (tries > 100) {
			window.clearInterval(timer);
		}
	}, 100);
}

export function createPreviewUiBridge(): UiBridge {
	return {
		renderMath(latex: string, display: boolean): HTMLElement | null {
			const host = document.createElement(display ? 'div' : 'span');
			host.className = 'preview-math';
			const run = () => {
				try {
					const out = mathJax()?.tex2chtml?.(latex, { display });
					if (out) {
						host.replaceChildren(out);
					}
				} catch {
					host.textContent = latex;
				}
			};
			if (mathJax()?.tex2chtml) {
				run();
			} else {
				host.textContent = latex;
				whenMathJaxReady(run);
			}
			return host;
		},

		finishRenderMath(): void {
			refreshMathStyles();
		},

		// Mock vault: only the generated demo data file exists.
		async readVaultText(path: string): Promise<string | null> {
			logPreviewEvent('obsidian-only', `vault read: ${path}`);
			const seed = DEMO_FIELD_FILES[path.trim()];
			return seed === undefined ? null : demoFieldCsv(seed);
		},
		async pickVaultFile(extensions: string[]): Promise<string | null> {
			// Hand out the demo files in turn, so adding several shows different cubes.
			const files = Object.keys(DEMO_FIELD_FILES);
			const path = files[pickCount++ % files.length];
			logPreviewEvent('obsidian-only', `file picker (${extensions.join(', ')}) → ${path}`);
			return path;
		},
		vaultFileVersion(path: string): string | null {
			return DEMO_FIELD_FILES[path.trim()] === undefined ? null : 'demo';
		},

		showNotice(message: string): void {
			logPreviewEvent('notice', message);
			const el = document.createElement('div');
			el.className = 'preview-notice';
			el.textContent = message;
			noticeContainer().appendChild(el);
			window.setTimeout(() => {
				el.classList.add('is-leaving');
				window.setTimeout(() => el.remove(), 200);
			}, NOTICE_TIMEOUT_MS);
		},

		showMenu(event: MouseEvent, items: UiMenuItem[]): void {
			logPreviewEvent('menu', `menu opened: ${items.map(i => i.title).join(' · ')}`);
			closeOpenMenus();

			const menu = document.createElement('div');
			menu.className = 'preview-menu';
			for (const entry of items) {
				const item = document.createElement('button');
				item.type = 'button';
				item.className = 'preview-menu-item';
				item.classList.toggle('is-checked', entry.checked === true);
				item.textContent = entry.title;
				item.addEventListener('click', () => {
					closeOpenMenus();
					logPreviewEvent('action', `menu item: ${entry.title}`);
					entry.onClick();
				});
				menu.appendChild(item);
			}

			document.body.appendChild(menu);
			const { innerWidth, innerHeight } = window;
			const rect = menu.getBoundingClientRect();
			menu.style.left = `${Math.min(event.clientX, innerWidth - rect.width - 8)}px`;
			menu.style.top = `${Math.min(event.clientY, innerHeight - rect.height - 8)}px`;

			window.setTimeout(() => {
				const dismiss = (evt: MouseEvent) => {
					if (!menu.contains(evt.target as Node)) {
						closeOpenMenus();
						document.removeEventListener('mousedown', dismiss);
					}
				};
				document.addEventListener('mousedown', dismiss);
			}, 0);
		},
	};
}
