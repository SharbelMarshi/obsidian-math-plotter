/**
 * Tiny event bus for the preview shell's console panel. Every action that would
 * normally hit Obsidian gets logged here, so nothing fails silently.
 */

export type PreviewEventKind = 'notice' | 'menu' | 'action' | 'obsidian-only' | 'error';

export interface PreviewEvent {
	kind: PreviewEventKind;
	message: string;
	time: string;
}

type Listener = (event: PreviewEvent) => void;

const listeners = new Set<Listener>();
const history: PreviewEvent[] = [];
const MAX_HISTORY = 200;

export function onPreviewEvent(listener: Listener): () => void {
	listeners.add(listener);
	return () => listeners.delete(listener);
}

export function getPreviewEvents(): readonly PreviewEvent[] {
	return history;
}

export function clearPreviewEvents(): void {
	history.length = 0;
}

export function logPreviewEvent(kind: PreviewEventKind, message: string): void {
	const event: PreviewEvent = {
		kind,
		message,
		time: new Date().toLocaleTimeString(undefined, { hour12: false }),
	};
	history.push(event);
	if (history.length > MAX_HISTORY) {
		history.shift();
	}
	for (const listener of listeners) {
		listener(event);
	}
}
