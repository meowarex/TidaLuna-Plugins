// Based on visiuun's DJ cover transitions <3 (github.com/visiuun/tidaluna-plugins)

// MARKER: Cover Transitions
//   Covers ripple into each other on song change <3

import { PlayState } from "@luna/lib";
import { ART_TILE_SELECTOR, MINI_ART_SELECTOR } from "../artwork";
import { settings } from "../Settings";
import { crossfadeSupported, playingLocally, tidalCrossfade, visDjDrawsCovers } from "./playback-state";

// Tidal's playing cover (always there)
const COVER_SOURCE = '[data-test="footer-player"] [data-test="current-media-imagery"]';
// Big enough for 2x screens
const COVER_RES = "1280x1280";
// Old cover waits this long for the new one
const LOAD_TIMEOUT_S = 2.5;
const ABORT_FADE_S = 0.25;
// then fades out over this
const FADE_OUT_S = 0.35;
// New cover waits this long for Tidal
const LAND_TIMEOUT_S = 2;
// Grab the next cover this early
const PREFETCH_S = 20;
// shaka's two players (crossfades between them)
const PLAYER_MEDIA = "#tidal-player-root video, #tidal-player-root audio";

// On, and DJ by Vis isn't doing it
export const coverTransitionsActive = (): boolean =>
	!!settings.coverTransitions && !visDjDrawsCovers();

// Tidal crossfade length (0 = not following it)
export const tidalCrossfadeMs = (): number => {
	if (!settings.coverFollowCrossfade || !crossfadeSupported() || !playingLocally()) return 0;
	const xf = tidalCrossfade();
	return xf.enabled ? xf.ms : 0;
};

// Skips / manual changes (crossfades use their own length)
export const coverTransitionMs = (): number =>
	Math.max(0.5, Number(settings.coverTransitionSecs) || 3) * 1000;
// A bit sharper than GL picks
const MIP_SHARPEN = -0.5;

const WAVE_VERTEX = `#version 300 es
out vec2 v_st;
void main() {
  vec2 quad[6] = vec2[6](vec2(-1.0, -1.0), vec2(1.0, -1.0), vec2(-1.0, 1.0), vec2(-1.0, 1.0), vec2(1.0, -1.0), vec2(1.0, 1.0));
  vec2 corner = quad[gl_VertexID];
  v_st = vec2(corner.x * 0.5 + 0.5, 0.5 - corner.y * 0.5);
  gl_Position = vec4(corner, 0.0, 1.0);
}`;

const WAVE_FRAGMENT = `#version 300 es
precision highp float;
precision highp sampler2D;
in vec2 v_st;
out vec4 fragColor;
uniform sampler2D u_oldArt;
uniform sampler2D u_newArt;
uniform float u_mix;      // 0 old, 1 new
uniform float u_clock;   // seconds in
uniform float u_pulse;   // song change pulse
uniform float u_pulseAge;  // seconds since the pulse
uniform float u_jitter;
uniform float u_fade;
uniform vec2 u_sizePx;      // px
uniform float u_cornerPx; // px
uniform vec3 u_hue;      // new cover colour
uniform vec2 u_fitOld;      // cover crop
uniform vec2 u_fitNew;
uniform vec2 u_mips;     // mip levels

float rnd2(vec2 q) {
  q = fract(q * vec2(123.34, 456.21));
  q += dot(q, q + 45.32);
  return fract(q.x * q.y);
}
float vnoise(vec2 q) {
  vec2 k = floor(q);
  vec2 w = fract(q);
  w = w * w * (3.0 - 2.0 * w);
  return mix(mix(rnd2(k), rnd2(k + vec2(1.0, 0.0)), w.x), mix(rnd2(k + vec2(0.0, 1.0)), rnd2(k + vec2(1.0, 1.0)), w.x), w.y);
}
float octaves(vec2 q) {
  float acc = 0.0;
  float amp = 0.5;
  for (int k = 0; k < 4; k++) {
    acc += amp * vnoise(q);
    q = q * 2.03 + 17.1;
    amp *= 0.5;
  }
  return acc;
}
// Distance to the rounded edge
float edgeDist(vec2 uv) {
  vec2 q = abs(uv - 0.5) * u_sizePx - (u_sizePx * 0.5 - u_cornerPx);
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - u_cornerPx;
}
// Mirror past the edge (no smearing)
vec2 mirrorUv(vec2 uv) { return 1.0 - abs(1.0 - mod(uv, 2.0)); }
vec3 oldAt(vec2 uv) { return textureLod(u_oldArt, (mirrorUv(uv) - 0.5) * u_fitOld + 0.5, u_mips.x).rgb; }
vec3 newAt(vec2 uv) { return textureLod(u_newArt, (mirrorUv(uv) - 0.5) * u_fitNew + 0.5, u_mips.y).rgb; }
// Little RGB split
vec3 oldFringe(vec2 uv, vec2 off) { return vec3(oldAt(uv + off).r, oldAt(uv).g, oldAt(uv - off).b); }
vec3 newFringe(vec2 uv, vec2 off) { return vec3(newAt(uv + off).r, newAt(uv).g, newAt(uv - off).b); }

void main() {
  vec2 uv = v_st;
  vec2 fromMid = uv - 0.5;
  float radial = length(fromMid);
  float mask = smoothstep(0.75, -0.75, edgeDist(uv));

  // Ring from the middle on song change
  float swell = u_pulseAge > 0.0 ? exp(-abs(radial - u_pulseAge * 0.85) * 13.0) * u_pulse : 0.0;
  vec2 bentUv = 0.5 + fromMid + normalize(fromMid + 1e-5) * swell * 0.04;
  vec2 aberr = fromMid * (0.05 * swell);
  float busy = step(0.002, u_mix) * step(u_mix, 0.998);

  // The wave crossing the cover
  float w = uv.x * 0.74 + uv.y * 0.26 + sin(uv.y * 7.0 + u_clock * 1.7) * 0.045 + (octaves(uv * 3.0 + u_jitter + vec2(0.0, u_clock * 0.08)) - 0.47) * 0.16;
  float gap = w - mix(-0.2, 1.2, u_mix);
  float side = smoothstep(-0.01, 0.01, gap);
  // Ripples around it
  float bulge = exp(-abs(gap) * 9.0) * busy;
  float wiggle = sin(gap * 70.0 - u_clock * 5.0) * exp(-abs(gap) * 7.0) * busy;
  vec2 shove = vec2(0.74, 0.26) * (bulge * 0.07 + wiggle * 0.018);
  vec3 shade = mix(newFringe(bentUv - shove, aberr + vec2(0.01 * bulge, 0.0)), oldFringe(bentUv + shove, aberr + vec2(0.02 * bulge, 0.0)), side);
  shade *= 1.0 + wiggle * 0.18;
  float shine = (exp(-abs(gap) * 45.0) * 1.4 + exp(-abs(gap) * 8.0) * 0.25) * busy;

  // Glow on the wave, new cover's colour
  vec3 hueLight = mix(u_hue, vec3(1.0), 0.55);
  float headroom = 1.0 - 0.65 * dot(shade, vec3(0.3, 0.6, 0.1));
  shade += shine * 0.3 * hueLight * headroom;
  // Ring glow
  shade += swell * 0.1 * headroom;

  fragColor = vec4(shade, 1.0) * mask * u_fade;
}`;

const WAVE_UNIFORMS = [
	"u_oldArt",
	"u_newArt",
	"u_mix",
	"u_clock",
	"u_pulse",
	"u_pulseAge",
	"u_jitter",
	"u_fade",
	"u_sizePx",
	"u_cornerPx",
	"u_hue",
	"u_fitOld",
	"u_fitNew",
	"u_mips",
] as const;
type WaveUniform = (typeof WAVE_UNIFORMS)[number];

type Rgb = [number, number, number];

// A cover on the GPU
interface Art {
	key: string;
	gpuTex: WebGLTexture;
	w: number;
	h: number;
	// Its own colour
	colour: Rgb;
}

// One frame of a swap
interface WaveFrame {
	mix: number;
	clock: number;
	pulse: number;
	pulseAge: number;
	fade: number;
}

interface Swap {
	from: Art;
	// null while loading
	to: Art | null;
	toKey: string;
	jitter: number;
	heldSince: number;
	// Crossfades start now, others once loaded
	start: number;
	end: number;
	span: number;
	abortAt: number;
	// Tidal shows it too (overlay can go)
	landedAt: number;
}

// Next track's cover, fetched early
interface Upcoming {
	key: string;
	url: string;
	art: Art | null;
}

const ease3 = (x: number): number => {
	const t = Math.min(1, Math.max(0, x));
	return t * t * (3 - 2 * t);
};

// FNV-1a hash
const strHash = (s: string): number => {
	let h = 2166136261;
	for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0;
	return h;
};
const jitterFor = (key: string): number => (strHash(key) % 1000) / 37;

// Punchier average colour (reads better as light)
const punchUp = (raw: Rgb): Rgb => {
	const mean = (raw[0] + raw[1] + raw[2]) / 3;
	return raw.map((v) => Math.min(1, Math.max(0, mean + (v - mean) * 1.6 + 0.12))) as Rgb;
};

let tinyCtx: CanvasRenderingContext2D | null = null;
const meanColour = (source: CanvasImageSource): Rgb => {
	try {
		if (!tinyCtx) {
			const c = document.createElement("canvas");
			c.width = 4;
			c.height = 4;
			tinyCtx = c.getContext("2d", { willReadFrequently: true });
		}
		if (!tinyCtx) return [1, 1, 1];
		tinyCtx.clearRect(0, 0, 4, 4);
		tinyCtx.drawImage(source, 0, 0, 4, 4);
		const { data } = tinyCtx.getImageData(0, 0, 4, 4);
		const sum: Rgb = [0, 0, 0];
		for (let i = 0; i < data.length; i += 4) {
			sum[0] += data[i];
			sum[1] += data[i + 1];
			sum[2] += data[i + 2];
		}
		const n = (data.length / 4) * 255;
		return punchUp([sum[0] / n, sum[1] / n, sum[2] / n]);
	} catch {
		return [1, 1, 1];
	}
};

// Same cover at any size
const artKey = (url: string): string => url.replace(/\d+x\d+/, "#").split("?")[0];

const currentArtUrl = (): string | null => {
	const imagery = document.querySelector(COVER_SOURCE);
	if (!imagery) return null;
	const img = imagery.querySelector("img");
	if (img?.src) return img.src;
	return imagery.querySelector("video")?.getAttribute("poster") || null;
};

// Clean copy for WebGL (no tainted canvas)
const fetchArt = async (src: string): Promise<ImageBitmap | HTMLImageElement> => {
	try {
		const res = await fetch(src);
		if (!res.ok) throw new Error(`HTTP ${res.status}`);
		return await createImageBitmap(await res.blob());
	} catch {
		return await new Promise<HTMLImageElement>((resolve, reject) => {
			const img = new Image();
			img.crossOrigin = "anonymous";
			img.onload = () => resolve(img);
			img.onerror = () => reject(new Error(`Failed to load ${src}`));
			img.src = src;
		});
	}
};

// MARKER: Cover Transitions (GL)

class WaveGl {
	readonly canvas = document.createElement("canvas");
	readonly gl: WebGL2RenderingContext;
	lost = false;
	private readonly prog: WebGLProgram;
	private readonly vao: WebGLVertexArrayObject;
	private readonly u: Record<WaveUniform, WebGLUniformLocation | null>;

	static create(): WaveGl | null {
		try {
			return new WaveGl();
		} catch {
			return null;
		}
	}

	private constructor() {
		const gl = this.canvas.getContext("webgl2", {
			alpha: true,
			premultipliedAlpha: true,
			antialias: false,
			depth: false,
			stencil: false,
		});
		if (!gl) throw new Error("no WebGL2");
		this.gl = gl;
		this.canvas.addEventListener("webglcontextlost", (e) => {
			e.preventDefault();
			this.lost = true;
		});
		const prog = gl.createProgram();
		const vao = gl.createVertexArray();
		if (!prog || !vao) throw new Error("GL objects");
		for (const [type, src] of [
			[gl.VERTEX_SHADER, WAVE_VERTEX],
			[gl.FRAGMENT_SHADER, WAVE_FRAGMENT],
		] as const) {
			const sh = gl.createShader(type);
			if (!sh) throw new Error("createShader");
			gl.shaderSource(sh, src);
			gl.compileShader(sh);
			if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
				throw new Error(`cover shader: ${gl.getShaderInfoLog(sh)}`);
			}
			gl.attachShader(prog, sh);
			gl.deleteShader(sh);
		}
		gl.linkProgram(prog);
		if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) {
			throw new Error(`cover program: ${gl.getProgramInfoLog(prog)}`);
		}
		this.prog = prog;
		this.vao = vao;
		this.u = Object.fromEntries(
			WAVE_UNIFORMS.map((n) => [n, gl.getUniformLocation(prog, n)]),
		) as Record<WaveUniform, WebGLUniformLocation | null>;
	}

	toTexture(source: ImageBitmap | HTMLImageElement): WebGLTexture | null {
		const gl = this.gl;
		const gpuTex = gl.createTexture();
		if (!gpuTex) return null;
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, gpuTex);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
		gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
		try {
			gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, gl.RGBA, gl.UNSIGNED_BYTE, source);
		} catch {
			// Tainted (no CORS)
			gl.deleteTexture(gpuTex);
			return null;
		}
		gl.generateMipmap(gl.TEXTURE_2D);
		return gpuTex;
	}

	free(art: Art | null): void {
		if (art && !this.lost) this.gl.deleteTexture(art.gpuTex);
	}

	// Draw one frame (top-left of the canvas)
	render(f: WaveFrame, a: Art, b: Art, jitter: number, w: number, h: number, radius: number): void {
		const gl = this.gl;
		if (this.canvas.width < w || this.canvas.height < h) {
			this.canvas.width = Math.max(this.canvas.width, w);
			this.canvas.height = Math.max(this.canvas.height, h);
		}
		// object-fit: cover + matching mip level
		const fit = (art: Art): [number, number, number] => {
			const rel = w / h / (art.w / art.h);
			const fx = Math.min(rel, 1);
			const fy = Math.min(1 / rel, 1);
			return [fx, fy, Math.max(Math.log2((art.w * fx) / w) + MIP_SHARPEN, 0)];
		};
		const fa = fit(a);
		const fb = fit(b);
		gl.viewport(0, this.canvas.height - h, w, h);
		gl.disable(gl.BLEND);
		gl.clearColor(0, 0, 0, 0);
		gl.clear(gl.COLOR_BUFFER_BIT);
		gl.useProgram(this.prog);
		gl.bindVertexArray(this.vao);
		gl.activeTexture(gl.TEXTURE1);
		gl.bindTexture(gl.TEXTURE_2D, b.gpuTex);
		gl.activeTexture(gl.TEXTURE0);
		gl.bindTexture(gl.TEXTURE_2D, a.gpuTex);
		const u = this.u;
		gl.uniform1i(u.u_oldArt, 0);
		gl.uniform1i(u.u_newArt, 1);
		gl.uniform1f(u.u_mix, f.mix);
		gl.uniform1f(u.u_clock, f.clock);
		gl.uniform1f(u.u_pulse, f.pulse);
		gl.uniform1f(u.u_pulseAge, f.pulseAge);
		gl.uniform1f(u.u_jitter, jitter);
		gl.uniform1f(u.u_fade, f.fade);
		gl.uniform2f(u.u_sizePx, w, h);
		gl.uniform1f(u.u_cornerPx, Math.min(Math.max(radius, 0), Math.min(w, h) / 2));
		gl.uniform3f(u.u_hue, b.colour[0], b.colour[1], b.colour[2]);
		gl.uniform2f(u.u_fitOld, fa[0], fa[1]);
		gl.uniform2f(u.u_fitNew, fb[0], fb[1]);
		gl.uniform2f(u.u_mips, fa[2], fb[2]);
		gl.drawArrays(gl.TRIANGLES, 0, 6);
		gl.bindVertexArray(null);
	}

	dispose(): void {
		this.gl.getExtension("WEBGL_lose_context")?.loseContext();
	}
}

// MARKER: Cover Transitions (overlays)

// Can't hold children, so canvas goes beside
const REPLACED_TAGS = new Set(["IMG", "PICTURE", "VIDEO", "CANVAS", "SVG"]);

// Canvas laid over one cover
class Overlay {
	private readonly canvas = document.createElement("canvas");
	private readonly ctx = this.canvas.getContext("2d");
	private tile: HTMLElement | null = null;
	private mount: HTMLElement | null = null;
	private mountPositioned = false;

	constructor(private readonly selector: string) {
		this.canvas.className = "rl-art-wave";
		this.canvas.setAttribute("aria-hidden", "true");
	}

	// Sit over the cover (null when off screen)
	attach(): { w: number; h: number; radius: number } | null {
		const tile = document.querySelector<HTMLElement>(this.selector);
		if (!tile?.isConnected || !this.ctx) return this.hide();
		const visible =
			typeof tile.checkVisibility === "function"
				? tile.checkVisibility({ checkVisibilityCSS: true })
				: getComputedStyle(tile).visibility !== "hidden";
		if (!visible || tile.offsetWidth < 2 || tile.offsetHeight < 2) return this.hide();

		const mount = REPLACED_TAGS.has(tile.tagName) ? tile.parentElement : tile;
		if (!mount) return this.hide();
		if (mount !== this.mount) {
			this.releaseMount();
			this.mount = mount;
			if (getComputedStyle(mount).position === "static") {
				this.mountPositioned = true;
				mount.style.position = "relative";
			}
		}
		this.tile = tile;
		if (this.canvas.parentNode !== mount) mount.appendChild(this.canvas);

		const style = this.canvas.style;
		if (mount === tile) {
			style.left = "0px";
			style.top = "0px";
		} else {
			style.left = `${tile.offsetLeft}px`;
			style.top = `${tile.offsetTop}px`;
		}
		style.width = `${tile.offsetWidth}px`;
		style.height = `${tile.offsetHeight}px`;

		const dpr = Math.min(window.devicePixelRatio || 1, 2);
		const w = Math.max(1, Math.round(tile.offsetWidth * dpr));
		const h = Math.max(1, Math.round(tile.offsetHeight * dpr));
		if (this.canvas.width !== w) this.canvas.width = w;
		if (this.canvas.height !== h) this.canvas.height = h;
		const raw = getComputedStyle(tile).borderTopLeftRadius;
		const r = Number.parseFloat(raw) || 0;
		const radius = raw.endsWith("%") ? (r / 100) * Math.min(w, h) : r * dpr;
		return { w, h, radius };
	}

	// Copy the frame we just drew
	paint(source: HTMLCanvasElement, w: number, h: number): void {
		if (!this.ctx) return;
		this.ctx.clearRect(0, 0, w, h);
		this.ctx.drawImage(source, 0, 0, w, h, 0, 0, w, h);
	}

	hide(): null {
		this.canvas.remove();
		this.releaseMount();
		this.tile = null;
		return null;
	}

	private releaseMount(): void {
		if (this.mount && this.mountPositioned) this.mount.style.removeProperty("position");
		this.mountPositioned = false;
		this.mount = null;
	}
}

// MARKER: Cover Transitions (controller)

// Next track's cover URL
const nextCoverUrl = async (): Promise<string | null> => {
	try {
		const next = await PlayState.nextMediaItem();
		return (await next?.coverUrl("1280")) ?? null;
	} catch {
		return null;
	}
};

// Crossfade started: next cover + when it ends
export type OnCrossfade = (coverUrl: string, endsAt: number) => void;

export class CoverSwap {
	private waveGl: WaveGl | null = null;
	private failed = false;
	// Cover on screen (next swap's from)
	private shown: Art | null = null;
	// What Tidal shows right now
	private shownKey: string | null = null;
	private swap: Swap | null = null;
	private next: Upcoming | null = null;
	// Track we already prefetched for
	private prefetchedFor: EventTarget | null = null;
	private token = 0;
	private nextToken = 0;
	private raf = 0;
	private readonly overlays = [
		new Overlay(ART_TILE_SELECTOR),
		new Overlay(MINI_ART_SELECTOR),
	];
	private readonly observer: MutationObserver;

	constructor(private readonly onCrossfade: OnCrossfade) {
		// Runs before paint so nobody sees the swap
		this.observer = new MutationObserver(this.onDomChange);
		this.observer.observe(document.body, {
			subtree: true,
			childList: true,
			attributes: true,
			attributeFilter: ["src", "poster"],
		});
		// Media events don't bubble, so capture
		document.addEventListener("play", this.onPlay, true);
		document.addEventListener("timeupdate", this.onTimeUpdate, true);
		this.onDomChange();
	}

	// Settings changed
	refresh(): void {
		if (!coverTransitionsActive()) {
			this.release();
			return;
		}
		this.failed = false;
		// A running swap loads its own cover
		if (this.swap) return;
		const url = currentArtUrl();
		if (url && this.shown?.key !== artKey(url)) this.park(artKey(url), url);
	}

	dispose(): void {
		this.observer.disconnect();
		document.removeEventListener("play", this.onPlay, true);
		document.removeEventListener("timeupdate", this.onTimeUpdate, true);
		this.release();
	}

	// MARKER: Cover Transitions (TIDAL crossfade)

	// Old track's player near its end
	private endingPlayer(except: EventTarget | null, withinS: number): number | null {
		for (const el of document.querySelectorAll<HTMLMediaElement>(PLAYER_MEDIA)) {
			if (el === except || el.paused || !Number.isFinite(el.duration)) continue;
			const left = (el.duration - el.currentTime) / (el.playbackRate || 1);
			if (left > 0 && left <= withinS) return left;
		}
		return null;
	}

	// Prefetch the next cover near the end
	private onTimeUpdate = (e: Event): void => {
		const el = e.target;
		if (!(el instanceof HTMLMediaElement) || el.paused || el === this.prefetchedFor) return;
		if (!coverTransitionsActive() || !el.closest("#tidal-player-root")) return;
		const ms = tidalCrossfadeMs();
		if (!ms || !Number.isFinite(el.duration)) return;
		if (el.duration - el.currentTime > ms / 1000 + PREFETCH_S) return;
		this.prefetchedFor = el;
		void this.prefetch();
	};

	private async prefetch(): Promise<void> {
		const token = ++this.nextToken;
		const url = await nextCoverUrl();
		if (token !== this.nextToken || !url) return;
		const key = artKey(url);
		if (key === this.shownKey || this.next?.key === key) return;
		this.forgetUpcoming();
		const next: Upcoming = { key, url, art: null };
		this.next = next;
		const art = await this.fetchToGpu(url, key).catch(() => null);
		if (this.next !== next) {
			this.waveGl?.free(art);
			return;
		}
		next.art = art;
	}

	private forgetUpcoming(): void {
		this.waveGl?.free(this.next?.art ?? null);
		this.next = null;
	}

	// New player starting = crossfade started
	private onPlay = (e: Event): void => {
		const el = e.target;
		if (!(el instanceof HTMLMediaElement) || el.currentTime > 1) return;
		if (!coverTransitionsActive() || !el.closest("#tidal-player-root")) return;
		const ms = tidalCrossfadeMs();
		if (!ms) return;
		const left = this.endingPlayer(el, ms / 1000 + 1);
		if (left === null) return;
		// Short fade if the old track's nearly done
		const span = Math.max(0.3, Math.min(ms / 1000, left));
		const startedAt = performance.now() / 1000;
		// New track does its own prefetch
		this.prefetchedFor = null;
		void this.followCrossfade(startedAt, span);
	};

	private async followCrossfade(startedAt: number, span: number): Promise<void> {
		// Queue may have changed since the prefetch
		const url = (await nextCoverUrl()) ?? this.next?.url;
		if (!url) return;
		const key = artKey(url);
		// Same cover, nothing to do
		if (key === this.shownKey || !coverTransitionsActive()) return;
		this.onCrossfade(url, (startedAt + span) * 1000);
		// Too late, skip it
		const now = performance.now() / 1000;
		if (now >= startedAt + span) return;
		this.startSwap(key, url, span, { start: startedAt, landed: false });
	}

	// MARKER: Cover Transitions (track change)

	private onDomChange = (): void => {
		const url = currentArtUrl();
		if (!url) return;
		const key = artKey(url);
		if (key === this.shownKey) return;
		const first = this.shownKey === null;
		this.shownKey = key;
		// New track, prefetch again later
		this.prefetchedFor = null;
		if (!coverTransitionsActive()) return;
		// Crossfade landed, already rippling
		if (this.swap?.toKey === key) {
			this.swap.landedAt ||= performance.now() / 1000;
			return;
		}
		if (!this.swap && this.shown?.key === key) return;
		// No crossfade (or a skip), ripple now
		if (!first && this.startSwap(key, url, coverTransitionMs() / 1000, { start: 0, landed: true })) return;
		this.park(key, url);
	};

	private gl(): WaveGl | null {
		if (this.waveGl?.lost) {
			// Context lost, everything went with it
			this.waveGl = null;
			this.shown = null;
			this.swap = null;
			this.next = null;
		}
		if (!this.waveGl && !this.failed) {
			this.waveGl = WaveGl.create();
			if (!this.waveGl) this.failed = true;
		}
		return this.waveGl;
	}

	private async fetchToGpu(url: string, key: string): Promise<Art | null> {
		const big = url.replace(/\d+x\d+/, COVER_RES);
		let source: ImageBitmap | HTMLImageElement;
		try {
			source = await fetchArt(big);
		} catch {
			// No big one, use Tidal's
			source = await fetchArt(url);
		}
		try {
			const r = this.gl();
			if (!r) return null;
			const colour = meanColour(source);
			const gpuTex = r.toTexture(source);
			if (!gpuTex) return null;
			const [w, h] =
				source instanceof HTMLImageElement
					? [source.naturalWidth, source.naturalHeight]
					: [source.width, source.height];
			return { key, gpuTex, w: Math.max(1, w), h: Math.max(1, h), colour };
		} finally {
			if (source instanceof ImageBitmap) source.close();
		}
	}

	// No swap, just get the cover ready
	private park(key: string, url: string): void {
		const token = ++this.token;
		void this.fetchToGpu(url, key)
			.catch(() => null)
			.then((art) => {
				if (token !== this.token || !coverTransitionsActive()) {
					this.waveGl?.free(art);
					return;
				}
				this.waveGl?.free(this.shown);
				this.shown = art;
			});
	}

	// Start a swap (false = nothing to start from)
	private startSwap(
		key: string,
		url: string,
		span: number,
		opts: { start: number; landed: boolean },
	): boolean {
		if (document.hidden || !this.gl()) return false;
		// Mid swap: keep whichever cover shows more
		const prev = this.swap;
		if (prev) {
			const keep = prev.to ?? prev.from;
			this.waveGl?.free(keep === prev.from ? prev.to : prev.from);
			this.waveGl?.free(this.shown);
			this.shown = keep;
			this.swap = null;
		}
		const from = this.shown;
		if (!from) return false;
		const now = performance.now() / 1000;
		const swap: Swap = {
			from,
			to: null,
			toKey: key,
			jitter: jitterFor(key),
			heldSince: now,
			start: opts.start,
			end: opts.start ? opts.start + span : 0,
			span: Math.max(0.1, span),
			abortAt: 0,
			landedAt: opts.landed ? now : 0,
		};
		this.shown = null;
		this.swap = swap;
		const token = ++this.token;
		const arrive = (art: Art | null) => {
			if (token !== this.token || this.swap !== swap) {
				this.waveGl?.free(art);
				return;
			}
			if (!art) {
				// No new cover, fade the old one out
				swap.abortAt ||= performance.now() / 1000;
				return;
			}
			swap.to = art;
			if (!swap.start) {
				swap.start = performance.now() / 1000;
				swap.end = swap.start + swap.span;
			}
		};
		// Already fetched (crossfade)
		const ready = this.next?.key === key ? this.next.art : null;
		if (ready && this.next) this.next.art = null;
		if (this.next?.key === key) this.next = null;
		if (ready) arrive(ready);
		else
			void this.fetchToGpu(url, key)
				.catch(() => null)
				.then(arrive);
		// Paint the old cover now, over the new
		if (this.drawFrame()) this.pump();
		return true;
	}

	private pump(): void {
		if (this.raf !== 0) return;
		this.raf = requestAnimationFrame(() => {
			this.raf = 0;
			if (this.drawFrame()) this.pump();
		});
	}

	// Draw this frame (false once done)
	private drawFrame(): boolean {
		const swap = this.swap;
		const r = this.waveGl;
		if (!swap || !r || r.lost || !coverTransitionsActive()) {
			this.endSwap(false);
			return false;
		}
		const now = performance.now() / 1000;
		let f: WaveFrame;
		if (!swap.to) {
			// Old cover holds while the new one loads
			if (!swap.abortAt && (now - swap.heldSince > LOAD_TIMEOUT_S || (swap.end && now >= swap.end))) swap.abortAt = now;
			const alpha = swap.abortAt ? 1 - (now - swap.abortAt) / ABORT_FADE_S : 1;
			if (alpha <= 0) {
				this.endSwap(false);
				return false;
			}
			f = { mix: 0, clock: 0, pulse: 0, pulseAge: -1, fade: alpha };
		} else {
			const span = swap.end - swap.start;
			const pulseAge = now - (swap.start + span / 2);
			// Done, wait for Tidal then fade out
			let alpha = 1;
			if (now >= swap.end) {
				if (!swap.landedAt && now - swap.end > LAND_TIMEOUT_S) swap.landedAt = swap.end + LAND_TIMEOUT_S;
				if (swap.landedAt) alpha = 1 - (now - Math.max(swap.end, swap.landedAt)) / FADE_OUT_S;
				if (alpha <= 0) {
					this.endSwap(true);
					return false;
				}
			}
			f = {
				mix: ease3((now - swap.start) / span),
				clock: Math.max(0, now - swap.start),
				pulse: pulseAge >= 0 ? Math.exp(-pulseAge * 2.2) : 0,
				pulseAge,
				fade: Math.min(1, alpha),
			};
		}
		const to = swap.to ?? swap.from;
		for (const s of this.overlays) {
			const at = s.attach();
			if (!at) continue;
			r.render(f, swap.from, to, swap.jitter, at.w, at.h, at.radius);
			s.paint(r.canvas, at.w, at.h);
		}
		return true;
	}

	// Swap over (or dropped)
	private endSwap(done: boolean): void {
		for (const s of this.overlays) s.hide();
		const swap = this.swap;
		this.swap = null;
		if (!swap) return;
		if (done && swap.to) {
			this.waveGl?.free(swap.from);
			this.waveGl?.free(this.shown);
			this.shown = swap.to;
			return;
		}
		this.waveGl?.free(swap.from);
		this.waveGl?.free(swap.to);
		// Ready the cover for next time
		const url = currentArtUrl();
		if (url && coverTransitionsActive()) this.park(artKey(url), url);
	}

	// Off, free the GL context <3
	private release(): void {
		this.token++;
		this.nextToken++;
		if (this.raf !== 0) cancelAnimationFrame(this.raf);
		this.raf = 0;
		for (const s of this.overlays) s.hide();
		this.swap = null;
		this.shown = null;
		this.next = null;
		this.prefetchedFor = null;
		this.waveGl?.dispose();
		this.waveGl = null;
	}
}
