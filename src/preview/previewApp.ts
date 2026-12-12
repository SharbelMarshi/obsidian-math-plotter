/* ── Preview shell ───────────────────────────────────────────────────────────
   Toolbar (surface · scenario · viewport · theme) + a frame that hosts the real
   plugin UI + an event console. The chrome stays deliberately plain so it does
   not interfere with judging the plugin's own design.
   ───────────────────────────────────────────────────────────────────────── */

import { setUiBridge } from '../ui/uiBridge';
import { applyMathGraphUiStyle } from '../ui/uiStyle';
import {
	clearPreviewEvents,
	getPreviewEvents,
	logPreviewEvent,
	onPreviewEvent,
	type PreviewEvent,
} from './previewEvents';
import { createPreviewUiBridge } from './previewUiBridge';
import { surfaces, type Cleanup, type Scenario, type Surface } from './scenarios';

type ThemeName = 'light' | 'dark';

interface ViewportPreset {
	id: string;
	label: string;
	width: string;
	hint: string;
}

/** Widths chosen to match where these views appear in Obsidian. */
const VIEWPORTS: ViewportPreset[] = [
	{ id: 'sidebar', label: 'Sidebar', width: '320px', hint: 'narrow side leaf' },
	{ id: 'narrow', label: 'Narrow', width: '560px', hint: 'split pane' },
	{ id: 'desktop', label: 'Desktop', width: '900px', hint: 'typical note width' },
	{ id: 'wide', label: 'Wide', width: '100%', hint: 'maximised window' },
];

interface PreviewState {
	surfaceId: string;
	scenarioId: string;
	viewportId: string;
	theme: ThemeName;
	consoleOpen: boolean;
}

const STORAGE_KEY = 'math-plotter-preview-state';

function loadState(): PreviewState {
	const fallback: PreviewState = {
		surfaceId: surfaces[0].id,
		scenarioId: surfaces[0].scenarios[0].id,
		viewportId: surfaces[0].defaultViewport,
		theme: window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light',
		consoleOpen: true,
	};
	try {
		const raw = window.localStorage.getItem(STORAGE_KEY);
		return raw ? { ...fallback, ...(JSON.parse(raw) as Partial<PreviewState>) } : fallback;
	} catch {
		return fallback;
	}
}

function saveState(state: PreviewState): void {
	try {
		window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
	} catch {
		/* private browsing — preview still works, it just forgets. */
	}
}

function resolveSurface(state: PreviewState): Surface {
	return surfaces.find(s => s.id === state.surfaceId) ?? surfaces[0];
}

function resolveScenario(surface: Surface, state: PreviewState): Scenario {
	return surface.scenarios.find(s => s.id === state.scenarioId) ?? surface.scenarios[0];
}

function el<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	cls?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const node = document.createElement(tag);
	if (cls) {
		node.className = cls;
	}
	if (text !== undefined) {
		node.textContent = text;
	}
	return node;
}

export function mountPreviewApp(root: HTMLElement): Cleanup {
	setUiBridge(createPreviewUiBridge());

	const state = loadState();
	let disposeScenario: Cleanup | null = null;

	root.empty();

	/* ── Toolbar ─────────────────────────────────────────────────────────── */

	const toolbar = el('div', 'preview-toolbar');

	const brand = el('div', 'preview-brand', 'Math Plotter');
	brand.appendChild(el('small', undefined, 'UI preview — not Obsidian'));
	toolbar.appendChild(brand);

	const surfaceControl = el('div', 'preview-control');
	surfaceControl.appendChild(el('label', undefined, 'Surface'));
	const surfaceSelect = el('select');
	surfaceSelect.id = 'preview-surface';
	surfaceControl.appendChild(surfaceSelect);
	toolbar.appendChild(surfaceControl);

	const scenarioControl = el('div', 'preview-control');
	scenarioControl.appendChild(el('label', undefined, 'State'));
	const scenarioSelect = el('select');
	scenarioSelect.id = 'preview-scenario';
	scenarioControl.appendChild(scenarioSelect);
	toolbar.appendChild(scenarioControl);

	const viewportControl = el('div', 'preview-control');
	viewportControl.appendChild(el('label', undefined, 'Width'));
	const viewportButtons = el('div', 'preview-viewport-presets');
	viewportControl.appendChild(viewportButtons);
	toolbar.appendChild(viewportControl);

	toolbar.appendChild(el('div', 'preview-spacer'));

	const reloadBtn = el('button', 'preview-btn', 'Remount');
	reloadBtn.type = 'button';
	reloadBtn.title = 'Re-render the current scenario from scratch';
	toolbar.appendChild(reloadBtn);

	const themeBtn = el('button', 'preview-btn');
	themeBtn.type = 'button';
	themeBtn.title = 'Toggle the Obsidian light/dark theme';
	toolbar.appendChild(themeBtn);

	/* ── Stage ───────────────────────────────────────────────────────────── */

	const body = el('div', 'preview-body');
	const stage = el('div', 'preview-stage');
	const frame = el('div', 'preview-frame');
	const frameLabel = el('div', 'preview-frame-label');
	const frameLabelLeft = el('span');
	const frameLabelRight = el('span');
	frameLabel.append(frameLabelLeft, frameLabelRight);
	const noteEl = el('p', 'preview-note');
	const mount = el('div', 'preview-mount obsidian-surface');
	frame.append(frameLabel, noteEl, mount);
	stage.appendChild(frame);
	body.appendChild(stage);

	/* ── Event console ───────────────────────────────────────────────────── */

	const consoleEl = el('div', 'preview-console');
	const consoleHead = el('div', 'preview-console-head');
	const consoleTitle = el('span', undefined, 'Preview events');
	const consoleToggle = el('span', undefined, '▾');
	const consoleClear = el('button', 'preview-btn', 'Clear');
	consoleClear.type = 'button';
	consoleHead.append(consoleToggle, consoleTitle, el('div', 'preview-spacer'), consoleClear);
	const consoleLog = el('div', 'preview-console-log');
	consoleEl.append(consoleHead, consoleLog);
	body.appendChild(consoleEl);

	root.append(toolbar, body);

	/* ── Rendering ───────────────────────────────────────────────────────── */

	function appendLogRow(event: PreviewEvent): void {
		const row = el('div', 'preview-log-row');
		row.dataset.kind = event.kind;
		row.append(
			el('span', 'preview-log-time', event.time),
			el('span', 'preview-log-kind', event.kind),
			el('span', 'preview-log-msg', event.message),
		);
		consoleLog.appendChild(row);
		consoleLog.scrollTop = consoleLog.scrollHeight;
	}

	function renderLog(): void {
		consoleLog.empty();
		const events = getPreviewEvents();
		if (events.length === 0) {
			consoleLog.appendChild(el('div', 'preview-console-empty', 'Interactions that would touch Obsidian are logged here.'));
			return;
		}
		events.forEach(appendLogRow);
	}

	function applyTheme(): void {
		document.body.classList.toggle('theme-dark', state.theme === 'dark');
		document.body.classList.toggle('theme-light', state.theme !== 'dark');
		themeBtn.textContent = state.theme === 'dark' ? '◐ Dark' : '◑ Light';
		// The plugin sets its own UI-style class on the document body.
		applyMathGraphUiStyle(document);
	}

	function renderSurfaceOptions(): void {
		surfaceSelect.empty();
		for (const surface of surfaces) {
			const option = el('option', undefined, surface.label);
			option.value = surface.id;
			surfaceSelect.appendChild(option);
		}
		surfaceSelect.value = resolveSurface(state).id;
	}

	function renderScenarioOptions(): void {
		const surface = resolveSurface(state);
		scenarioSelect.empty();
		for (const scenario of surface.scenarios) {
			const option = el('option', undefined, scenario.label);
			option.value = scenario.id;
			scenarioSelect.appendChild(option);
		}
		scenarioSelect.value = resolveScenario(surface, state).id;
	}

	function renderViewportButtons(): void {
		viewportButtons.empty();
		for (const preset of VIEWPORTS) {
			const btn = el('button', 'preview-btn', preset.label);
			btn.type = 'button';
			btn.title = preset.hint;
			btn.classList.toggle('is-active', preset.id === state.viewportId);
			btn.addEventListener('click', () => {
				state.viewportId = preset.id;
				saveState(state);
				renderViewportButtons();
				applyViewport();
			});
			viewportButtons.appendChild(btn);
		}
	}

	function applyViewport(): void {
		const preset = VIEWPORTS.find(v => v.id === state.viewportId) ?? VIEWPORTS[2];
		const widthNote = resolveSurface(state).widthNote;
		frame.style.maxWidth = preset.width;
		frameLabelRight.textContent = widthNote
			? `${preset.label} · ${preset.width} — ${widthNote}`
			: `${preset.label} · ${preset.width}`;
	}

	function mountScenario(): void {
		disposeScenario?.();
		disposeScenario = null;
		mount.empty();

		const surface = resolveSurface(state);
		const scenario = resolveScenario(surface, state);
		frameLabelLeft.textContent = `${surface.label} — ${scenario.label}`;

		if (scenario.note) {
			noteEl.textContent = scenario.note;
			noteEl.style.removeProperty('display');
		} else {
			noteEl.style.display = 'none';
		}

		try {
			const cleanup = scenario.mount(mount);
			disposeScenario = typeof cleanup === 'function' ? cleanup : null;
		} catch (err) {
			const message = err instanceof Error ? `${err.message}\n${err.stack ?? ''}` : String(err);
			logPreviewEvent('error', `scenario "${scenario.id}" failed to mount: ${message}`);
			const box = mount.createDiv();
			box.style.padding = '24px';
			box.style.color = 'var(--text-error)';
			box.style.whiteSpace = 'pre-wrap';
			box.style.fontFamily = 'var(--font-monospace)';
			box.textContent = message;
		}
	}

	/* ── Wiring ──────────────────────────────────────────────────────────── */

	surfaceSelect.addEventListener('change', () => {
		const surface = surfaces.find(s => s.id === surfaceSelect.value) ?? surfaces[0];
		state.surfaceId = surface.id;
		state.scenarioId = surface.scenarios[0].id;
		state.viewportId = surface.defaultViewport;
		saveState(state);
		renderScenarioOptions();
		renderViewportButtons();
		applyViewport();
		mountScenario();
	});

	scenarioSelect.addEventListener('change', () => {
		state.scenarioId = scenarioSelect.value;
		saveState(state);
		mountScenario();
	});

	themeBtn.addEventListener('click', () => {
		state.theme = state.theme === 'dark' ? 'light' : 'dark';
		saveState(state);
		applyTheme();
		// Graph SVGs bake in theme colors at render time, so remount to re-read them.
		mountScenario();
	});

	reloadBtn.addEventListener('click', () => mountScenario());

	consoleHead.addEventListener('click', event => {
		if (event.target === consoleClear) {
			return;
		}
		state.consoleOpen = !state.consoleOpen;
		saveState(state);
		consoleEl.classList.toggle('is-collapsed', !state.consoleOpen);
		consoleToggle.textContent = state.consoleOpen ? '▾' : '▸';
	});

	consoleClear.addEventListener('click', () => {
		clearPreviewEvents();
		renderLog();
	});

	const unsubscribe = onPreviewEvent(event => {
		if (consoleLog.querySelector('.preview-console-empty')) {
			consoleLog.empty();
		}
		appendLogRow(event);
	});

	applyTheme();
	renderSurfaceOptions();
	renderScenarioOptions();
	renderViewportButtons();
	applyViewport();
	consoleEl.classList.toggle('is-collapsed', !state.consoleOpen);
	consoleToggle.textContent = state.consoleOpen ? '▾' : '▸';
	renderLog();
	mountScenario();

	return () => {
		unsubscribe();
		disposeScenario?.();
		root.empty();
	};
}
