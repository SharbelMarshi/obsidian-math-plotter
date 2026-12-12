/* Browser preview entry point. Never bundled into the Obsidian plugin. */

// Must come first: installs Obsidian's DOM helpers (createDiv/createEl/…) and
// the `activeDocument`/`activeWindow` globals the plugin's views rely on.
import './obsidianDom';

// The plugin's real stylesheet — the same file Obsidian loads.
import '../../styles.css';
// Obsidian variable shim + preview chrome, kept separate from the plugin CSS.
import './obsidian-preview.css';
import './preview.css';

import { mountPreviewApp } from './previewApp';

const root = document.getElementById('preview-root');
if (!root) {
	throw new Error('#preview-root missing from index.html');
}

let dispose = mountPreviewApp(root);

if (import.meta.hot) {
	// Accepting here covers the whole preview + plugin-UI module graph: any edit
	// below this entry point propagates up and re-mounts with fresh modules.
	import.meta.hot.accept('./previewApp', mod => {
		if (!mod) {
			return;
		}
		const next = mod as unknown as { mountPreviewApp: typeof mountPreviewApp };
		dispose?.();
		dispose = next.mountPreviewApp(root);
	});
}
