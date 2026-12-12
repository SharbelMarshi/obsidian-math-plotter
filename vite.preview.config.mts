/* ── Browser UI preview (development only) ───────────────────────────────────
   Serves `src/preview/` as a standalone app that mounts the plugin's real
   views. Completely separate from the Obsidian build: `esbuild.config.mjs`
   still produces main.js and never sees this file.
   ───────────────────────────────────────────────────────────────────────── */

import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { dirname, resolve } from 'node:path';
import { readFileSync } from 'node:fs';

const projectRoot = dirname(fileURLToPath(import.meta.url));
const previewRoot = resolve(projectRoot, 'src/preview');

/** Inline .woff2 imports as data: URLs, matching esbuild's `dataurl` loader for main.js
 *  (graph SVGs embed their fonts and are shown through <img>, which can't fetch URLs). */
const woff2DataUrl = {
	name: 'woff2-dataurl',
	enforce: 'pre' as const,
	load(id: string) {
		const file = id.split('?')[0];
		if (!file.endsWith('.woff2')) {
			return null;
		}
		const data = readFileSync(file).toString('base64');
		return `export default "data:font/woff2;base64,${data}";`;
	},
};

export default defineConfig({
	root: previewRoot,
	plugins: [woff2DataUrl],
	// Kept out of the repo root; `npm run preview:build` is only for sharing a
	// static snapshot of the preview, never for the plugin release.
	build: {
		outDir: resolve(projectRoot, 'dist/preview'),
		emptyOutDir: true,
	},
	server: {
		port: 5173,
		strictPort: false,
		open: false,
		fs: {
			// styles.css and the plugin sources live above the Vite root.
			allow: [projectRoot],
		},
	},
	resolve: {
		alias: [
			// The real `obsidian` package cannot execute in a browser. Views that
			// were decoupled use src/ui/uiBridge.ts instead; what remains (the
			// settings tab's Setting API) goes through this mock.
			{ find: /^obsidian$/, replacement: resolve(previewRoot, 'obsidian-mock.ts') },
			// Node-only modules reached from the settings tab.
			{
				find: /^.*\/octave\/octaveResolver$/,
				replacement: resolve(previewRoot, 'stubs/octaveResolver.ts'),
			},
			{
				find: /^.*\/octave\/octaveRunner$/,
				replacement: resolve(previewRoot, 'stubs/octaveRunner.ts'),
			},
		],
	},
});
