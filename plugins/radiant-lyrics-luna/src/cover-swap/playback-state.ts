// MARKER: Cover Transitions (playback state)
//   Crossfade + DJ checks (no Settings import here)

import { LunaPlugin, ReactiveStore } from "@luna/core";
import { redux } from "@luna/lib";

// Only the web player crossfades
export const crossfadeSupported = (): boolean => !("NativePlayerComponent" in window);

// Client name for the settings hover
export const nativeClientName = (): string =>
	(window as { __platform?: string }).__platform === "darwin" ? "macOS" : "Windows";

// Tidal's crossfade setting
export const tidalCrossfade = (): { enabled: boolean; ms: number } => {
	try {
		const s = (redux.store.getState() as any).settings;
		const ms = Math.max(0, Number(s?.crossfadeInMs) || 0);
		return { enabled: !!s?.crossfadeEnabled && ms > 0, ms };
	} catch {
		return { enabled: false, ms: 0 };
	}
};

// Playing here (not casting / Connect)
export const playingLocally = (): boolean => {
	try {
		return (redux.store.getState() as any).activePlayer?.activePlayer === "PLAYER_SDK";
	} catch {
		return false;
	}
};

// Recheck at most this often
const VIS_DJ_RECHECK_MS = 1000;
let visDjSeen = { at: Number.NEGATIVE_INFINITY, active: false };

// DJ by Vis drawing its own covers?
export const visDjDrawsCovers = (): boolean => {
	const now = performance.now();
	if (now - visDjSeen.at < VIS_DJ_RECHECK_MS) return visDjSeen.active;
	visDjSeen = { at: now, active: readVisDjCovers() };
	return visDjSeen.active;
};

const readVisDjCovers = (): boolean => {
	try {
		const dj = Object.values(LunaPlugin.plugins).find((p) => p.name === "@visiuun/dj");
		if (dj?.enabled !== true) return false;
		// Read DJ's loaded settings (don't make a copy)
		const cache = (
			ReactiveStore.getStore("@luna/pluginStorage") as unknown as {
				reactiveCache?: Record<string, { coverFx?: boolean } | undefined>;
			}
		).reactiveCache;
		// On by default in DJ
		return cache?.DJ?.coverFx !== false;
	} catch {
		return false;
	}
};
