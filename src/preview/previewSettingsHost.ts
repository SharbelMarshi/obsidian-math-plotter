/**
 * Browser stand-in for the plugin instance the settings UI talks to. Saving
 * logs to the preview console instead of writing `data.json`; the cache
 * clearing and re-render the real plugin performs on save are Obsidian-side.
 */
import type { MathGraphSettingsHost } from '../obsidian/settings';
import { mockSettings } from './mocks';
import { logPreviewEvent } from './previewEvents';

export function createMockSettingsHost(): MathGraphSettingsHost {
	return {
		settings: mockSettings,
		saveSettings: async () => {
			logPreviewEvent('obsidian-only', `Preview: would persist settings — ${JSON.stringify(mockSettings)}`);
		},
	};
}
