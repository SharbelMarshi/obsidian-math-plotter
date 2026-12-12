import { App, Modal } from 'obsidian';
import type MathGraphStudioPlugin from '../main';
import { replaceGraphBlockBody, type GraphBlockLocation } from './GraphBlockUpdater';
import { GraphBuilderPanel, type GraphBuilderHost } from '../ui/graphBuilderPanel';
import type { GraphSpec } from '../spec/graphSpec';
import { showNotice } from '../ui/uiBridge';

export interface GraphBuilderModalOptions {
	mode: 'insert' | 'edit';
	spec?: GraphSpec;
	location?: GraphBlockLocation;
	onInsert?: (spec: GraphSpec) => Promise<void>;
}

/**
 * Obsidian shell around {@link GraphBuilderPanel}. The modal owns everything
 * vault-specific — writing the block back to a note — while the panel owns the
 * form UI, which is also what the browser preview mounts.
 */
export class GraphBuilderModal extends Modal {
	private panel: GraphBuilderPanel | null = null;

	constructor(app: App, private plugin: MathGraphStudioPlugin, private options: GraphBuilderModalOptions) {
		super(app);
	}

	onOpen(): void {
		const { contentEl, titleEl, modalEl } = this;
		contentEl.empty();
		// Obsidian's `.modal` defaults to a narrow dialog width; tag both the
		// container and the dialog so styles.css can widen it.
		this.containerEl.addClass('mathgraph-modal-container');
		modalEl.addClass('mathgraph-modal-container', 'mathgraph-builder-modal');
		titleEl.hide();

		this.panel = new GraphBuilderPanel(contentEl, this.createHost(), {
			mode: this.options.mode,
			spec: this.options.spec,
		});
		this.panel.render();
	}

	private createHost(): GraphBuilderHost {
		return {
			settings: this.plugin.settings,
			submit: async (spec: GraphSpec) => {
				if (this.options.mode === 'edit' && this.options.location) {
					await replaceGraphBlockBody(this.app, this.options.location, spec);
					showNotice('Graph updated.');
				} else if (this.options.onInsert) {
					await this.options.onInsert(spec);
					showNotice('Graph inserted.');
				} else {
					await this.plugin.insertGraph(spec);
					showNotice('Graph inserted.');
				}
			},
			close: () => this.close(),
		};
	}

	onClose(): void {
		this.panel?.destroy();
		this.panel = null;
		this.modalEl.removeClass('mathgraph-modal-container');
		this.contentEl.empty();
	}
}
