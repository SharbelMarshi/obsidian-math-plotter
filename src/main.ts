import { MarkdownView, Notice, Plugin } from 'obsidian';
import { GraphRenderer } from './render/renderer';
import { resolvePluginBaseDir } from './obsidian/pluginPaths';
import { clearGraphRenderCache } from './render/graphRenderCache';
import { ensureTikzJaxFontsLoaded } from './tikz/tikzJaxFonts';
import { insertGraphBlockAtCursor } from './obsidian/GraphBlockUpdater';
import { GraphBuilderModal } from './obsidian/graphBuilderModal';
import { registerGraphProcessor } from './obsidian/graphProcessor';
import type { GraphSpec } from './spec/graphSpec';
import {
	DEFAULT_SETTINGS,
	MathGraphSettingTab,
	type MathGraphSettings,
} from './obsidian/settings';
import { applyMathGraphUiStyle } from './ui/uiStyle';
import { getCurrentTheme, type ThemeName } from './ui/graphThemeColors';
import {
	createThemeWatcher,
	refreshVisibleGraphsForThemeChange,
	rerenderGraphContainer,
	type GraphRerenderOptions,
} from './obsidian/graphThemeWatcher';
import { mergeLoadedSettings } from './obsidian/settingsGuards';
import { createObsidianUiBridge } from './obsidian/obsidianUiBridge';
import { setUiBridge } from './ui/uiBridge';
import { inlineGraphEditorExtension } from './obsidian/inlineGraphEditor';

export default class MathGraphStudioPlugin extends Plugin {
	settings: MathGraphSettings = DEFAULT_SETTINGS;
	renderer!: GraphRenderer;
	currentTheme: ThemeName = 'light';

	private themeWatcher: { disconnect: () => void } | null = null;
	private themeChangeCallbacks = new Set<(theme: ThemeName) => void>();

	async onload(): Promise<void> {
		// Route the shared views' notices/menus through the real Obsidian API.
		setUiBridge(createObsidianUiBridge(this.app));
		await this.loadSettings();
		this.applyUiStyle();

		const pluginBaseDir = resolvePluginBaseDir(this);
		if (!GraphRenderer.tikzJaxAssetsPresent(pluginBaseDir)) {
			console.warn(
				'[Math Plotter] TikZJax assets missing. Run `npm install && npm run build` in the plugin folder.',
				pluginBaseDir,
			);
		}

		this.renderer = new GraphRenderer(
			() => this.app.workspace.containerEl.ownerDocument.body.classList.contains('theme-dark'),
			() => ({
				lualatexPath: this.settings.lualatexPath,
				useLocalLuaLatexFallback: this.settings.useLocalLuaLatexFallback,
			}),
			pluginBaseDir,
			() => ensureTikzJaxFontsLoaded(this.app, this),
		);

		this.currentTheme = getCurrentTheme();
		this.initThemeWatcher();

		this.addCommand({
			id: 'insert-math-graph',
			name: 'Insert Function Plot',
			callback: () => this.openInsertModal(),
		});

		this.addRibbonIcon('line-chart', 'Insert Function Plot', () => {
			this.openInsertModal();
		});

		this.addSettingTab(new MathGraphSettingTab(this.app, this));
		this.registerEditorExtension(inlineGraphEditorExtension());
		registerGraphProcessor(this);
	}

	onunload(): void {
		this.themeWatcher?.disconnect();
		this.renderer.clearCache();
	}

	getCurrentTheme(): ThemeName {
		return getCurrentTheme();
	}

	onThemeChanged(callback: (theme: ThemeName) => void): () => void {
		this.themeChangeCallbacks.add(callback);
		return () => {
			this.themeChangeCallbacks.delete(callback);
		};
	}

	notifyThemeChanged(theme: ThemeName): void {
		for (const callback of this.themeChangeCallbacks) {
			callback(theme);
		}
	}

	refreshVisibleGraphsForThemeChange(): void {
		refreshVisibleGraphsForThemeChange(this.app);
	}

	rerenderGraphContainer(container: HTMLElement, options?: GraphRerenderOptions): void {
		rerenderGraphContainer(container, options);
	}

	initThemeWatcher(): void {
		this.themeWatcher?.disconnect();
		this.currentTheme = getCurrentTheme();
		this.themeWatcher = createThemeWatcher(this);
		this.register(() => this.themeWatcher?.disconnect());
	}

	async loadSettings(): Promise<void> {
		const saved: unknown = await this.loadData();
		this.settings = mergeLoadedSettings(saved);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
		this.applyUiStyle();
		this.renderer.clearCache();
		clearGraphRenderCache();
	}

	applyUiStyle(): void {
		applyMathGraphUiStyle(this.app.workspace.containerEl.ownerDocument);
	}

	openInsertModal(): void {
		const view = this.app.workspace.getActiveViewOfType(MarkdownView);
		if (!view) {
			new Notice('Open a note to insert a graph.');
			return;
		}

		new GraphBuilderModal(this.app, this, {
			mode: 'insert',
			onInsert: spec => this.insertGraph(spec),
		}).open();
	}

	async insertGraph(spec: GraphSpec): Promise<void> {
		await insertGraphBlockAtCursor(this.app, spec);
	}
}
