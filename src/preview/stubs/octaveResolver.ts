/**
 * Preview stub for `octave/octaveResolver`. The real module probes the file
 * system with `fs`, which cannot run in a browser. Aliased in
 * `vite.preview.config.ts` so the settings tab renders; detection always
 * reports "not found" and says so in the preview event log.
 */
import { logPreviewEvent } from '../previewEvents';

export const OCTAVE_CLI_DETECT_PATHS: string[] = ['/opt/homebrew/bin/octave-cli'];
export const DEFAULT_OCTAVE_CLI_PATH = '/opt/homebrew/bin/octave-cli';

export async function detectOctaveCli(): Promise<string | null> {
	logPreviewEvent('obsidian-only', 'detectOctaveCli() — needs the desktop file system; returning null');
	return null;
}

export async function resolveOctave(_customPath: string): Promise<string | null> {
	logPreviewEvent('obsidian-only', 'resolveOctave() — needs the desktop file system; returning null');
	return null;
}
