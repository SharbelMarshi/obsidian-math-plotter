/**
 * Preview stub for `octave/octaveRunner`. The real module spawns a child
 * process; in the browser we return a failing result and log it, so the UI
 * exercises its error path instead of silently doing nothing.
 */
import { logPreviewEvent } from '../previewEvents';

export interface OctaveTestResult {
	ok: boolean;
	path: string;
	stdout: string;
	stderr: string;
	exitCode?: number;
	error?: string;
}

export async function testOctaveCli(octavePathSetting: string): Promise<OctaveTestResult> {
	logPreviewEvent('obsidian-only', `testOctaveCli(${octavePathSetting || 'auto'}) — cannot spawn processes in a browser`);
	return {
		ok: false,
		path: octavePathSetting,
		stdout: '',
		stderr: '',
		error: 'Preview: Octave cannot run in the browser.',
	};
}
