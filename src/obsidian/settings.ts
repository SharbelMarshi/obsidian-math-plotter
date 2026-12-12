import { App, Notice, PluginSettingTab, Setting } from 'obsidian';
import type MathGraphStudioPlugin from '../main';
import { DEFAULT_OCTAVE_CLI_PATH, detectOctaveCli } from '../octave/octaveResolver';
import { testOctaveCli } from '../octave/octaveRunner';
import { mathgraphUiClassName } from '../ui/uiStyle';

export type RenderOutputFormat = 'svg' | 'png';

export interface MathGraphSettings {
	enableOctaveEngine: boolean;
	octavePath: string;
	preferOctaveFor3dSurfaces: boolean;
	preferOctaveForOdePdeNumeric: boolean;
	/** Advanced: retry failed renders with local LuaLaTeX when available. */
	useLocalLuaLatexFallback: boolean;
	/** Empty = auto-detect LuaLaTeX. Used only when fallback is enabled. */
	lualatexPath: string;
	renderOutputFormat: RenderOutputFormat;
	debugMode: boolean;
}

export const DEFAULT_SETTINGS: MathGraphSettings = {
	enableOctaveEngine: false,
	octavePath: '',
	preferOctaveFor3dSurfaces: false,
	preferOctaveForOdePdeNumeric: false,
	useLocalLuaLatexFallback: false,
	lualatexPath: '',
	renderOutputFormat: 'svg',
	debugMode: false,
};

/**
 * What the settings UI needs from its owner. The plugin satisfies this
 * structurally; the browser preview supplies a mock so the tab can render
 * without a vault.
 */
export interface MathGraphSettingsHost {
	settings: MathGraphSettings;
	saveSettings(): Promise<void>;
}

/**
 * Renders the settings UI into any container. Split out of
 * {@link MathGraphSettingTab} so the same markup can be mounted by the
 * standalone browser preview.
 */
export function renderMathGraphSettings(containerEl: HTMLElement, host: MathGraphSettingsHost): void {
	const rerenderSettingsTab = () => renderMathGraphSettings(containerEl, host);
	containerEl.empty();
	containerEl.addClass('mathgraph-settings-tab', mathgraphUiClassName());

	renderSection(containerEl, 'Output', section => {
		new Setting(section)
			.setName('Output format')
			.setDesc('Reading View uses SVG; PNG is used for export when selected.')
			.addDropdown(drop => {
				drop.addOption('svg', 'SVG');
				drop.addOption('png', 'PNG');
				drop.setValue(host.settings.renderOutputFormat);
				drop.onChange(async value => {
					host.settings.renderOutputFormat = value as RenderOutputFormat;
					await host.saveSettings();
				});
			});
	});

	renderSection(containerEl, 'Advanced', section => {
		new Setting(section)
			.setName('Use local LuaLaTeX fallback')
			.setDesc('When enabled, retry failed TikZJax renders with local LuaLaTeX if installed.')
			.addToggle(toggle => toggle
				.setValue(host.settings.useLocalLuaLatexFallback)
				.onChange(async value => {
					host.settings.useLocalLuaLatexFallback = value;
					await host.saveSettings();
					rerenderSettingsTab();
				}));

		if (host.settings.useLocalLuaLatexFallback) {
			new Setting(section)
				.setName('LuaLaTeX path')
				.setDesc('Leave empty to auto-detect.')
				.addText(text => text
					.setPlaceholder('/Library/TeX/texbin/lualatex')
					.setValue(host.settings.lualatexPath)
					.onChange(async value => {
						host.settings.lualatexPath = value.trim();
						await host.saveSettings();
					}));
		}

		new Setting(section)
			.setName('Enable Octave engine')
			.setDesc('Optional external numerical sampler. Off by default.')
			.addToggle(toggle => toggle
				.setValue(host.settings.enableOctaveEngine)
				.onChange(async value => {
					host.settings.enableOctaveEngine = value;
					await host.saveSettings();
					rerenderSettingsTab();
				}));

		if (!host.settings.enableOctaveEngine) {
			return;
		}

		new Setting(section)
			.setName('Octave CLI path')
			.setDesc('Use octave-cli if available.')
			.addText(text => {
				text
					.setPlaceholder(DEFAULT_OCTAVE_CLI_PATH)
					.setValue(host.settings.octavePath)
					.onChange(async value => {
						host.settings.octavePath = value.trim();
						await host.saveSettings();
					});
			})
			.addButton(btn => {
				btn.setButtonText('Detect Octave CLI');
				btn.onClick(async () => {
					const detected = await detectOctaveCli();
					if (detected) {
						host.settings.octavePath = detected;
						await host.saveSettings();
						new Notice(`Detected: ${detected}`);
						rerenderSettingsTab();
					} else {
						new Notice('Octave CLI not found.');
					}
				});
			});

		new Setting(section)
			.setName('Test Octave')
			.setDesc('Check the configured Octave CLI.')
			.addButton(btn => {
				btn.setButtonText('Test Octave');
				btn.onClick(async () => {
					btn.setDisabled(true);
					try {
						const result = await testOctaveCli(host.settings.octavePath);
						if (result.ok) {
							new Notice('Octave CLI works.');
						} else {
							new Notice('Octave CLI failed. Check the Octave CLI path.');
							console.warn('[Math Plotter] Octave test failed', result);
						}
					} finally {
						btn.setDisabled(false);
					}
				});
			});

		new Setting(section)
			.setName('Prefer Octave for 3D surfaces')
			.setDesc('Use Octave instead of the built-in sampler when enabled.')
			.addToggle(toggle => toggle
				.setValue(host.settings.preferOctaveFor3dSurfaces)
				.onChange(async value => {
					host.settings.preferOctaveFor3dSurfaces = value;
					await host.saveSettings();
				}));

		new Setting(section)
			.setName('Prefer Octave for ODE/PDE numeric mode')
			.setDesc('Use Octave when numericMode is set on a graph.')
			.addToggle(toggle => toggle
				.setValue(host.settings.preferOctaveForOdePdeNumeric)
				.onChange(async value => {
					host.settings.preferOctaveForOdePdeNumeric = value;
					await host.saveSettings();
				}));
	});

	renderSection(containerEl, 'Debug', section => {
		new Setting(section)
			.setName('Debug mode')
			.setDesc('Include generated TikZ in error details.')
			.addToggle(toggle => toggle
				.setValue(host.settings.debugMode)
				.onChange(async value => {
					host.settings.debugMode = value;
					await host.saveSettings();
				}));
	});
}

function renderSection(
	parent: HTMLElement,
	title: string,
	renderContent: (sectionBody: HTMLElement) => void,
): void {
	const card = parent.createDiv({ cls: 'mathgraph-settings-section' });
	card.createDiv({ cls: 'mathgraph-settings-section-title', text: title });
	const body = card.createDiv({ cls: 'mathgraph-section-body mathgraph-settings-section-body' });
	renderContent(body);
}

/** Obsidian shell around {@link renderMathGraphSettings}. */
export class MathGraphSettingTab extends PluginSettingTab {
	constructor(app: App, private plugin: MathGraphStudioPlugin) {
		super(app, plugin);
	}

	display(): void {
		renderMathGraphSettings(this.containerEl, this.plugin);
	}
}
