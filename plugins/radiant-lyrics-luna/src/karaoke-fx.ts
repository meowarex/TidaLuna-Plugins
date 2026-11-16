// MARKER: Karaoke FX
//   Rising Words, Instrumental Dots, stacked bg vocals <3

import karaokeFxCss from "file://karaoke-fx.css?minify";

export { karaokeFxCss };

// One timed bit of a word
export interface MotionSyl {
	el: HTMLElement;
	start: number; // ms
	end: number; // ms
}

type GlyphMode = "swell" | "climb" | "still";

interface Piece {
	el: HTMLElement;
	width: number;
	offset: number;
	fontSize: number;
}

// One word, ready to animate
export interface MotionWord {
	// What lifts (word wrapper or merged span)
	target: HTMLElement;
	syllables: MotionSyl[];
	// What the sweep paints
	pieces: HTMLElement[];
	// Letter wrappers that move
	letterBoxes: HTMLElement[];
	// Letters per syllable (each gets its own slice)
	sylPieces: HTMLElement[][];
	sylPhase: Array<0 | 1 | 2>;
	sylAnims: Animation[][];
	mode: GlyphMode;
	// Eased word sweep on (.ease)
	sweep: boolean;
	// Rising Words on
	rise: boolean;
	start: number;
	// Stops at the next word's start
	end: number;
	// Real length (letters time off this)
	length: number;
	count: number;
	cjk: boolean;
	rtl: boolean;
	// 0 unlit, 1 wiping, 2 lit, -1 fresh
	phase: -1 | 0 | 1 | 2;
	lifted: boolean;
	sizes: { pieces: Piece[]; widths: number[]; width: number } | null;
	anims: Animation[];
}

// Instrumental break dots
export interface BreakDots {
	el: HTMLElement;
	dots: HTMLElement[];
	start: number;
	end: number;
	state: 0 | 1 | 2; // hidden, showing, leaving
}

export interface MotionLine {
	sung?: MotionWord[];
}

const RTL_SCRIPT = /[֐-ࣿ]/;
const HAN_KANA = /[㐀-䶿一-鿿぀-ヿ]/;
const HAN_KANA_SOFT = /[㐀-䶿一-鿿぀-ヿ가-힯]/;

const SOFT_EM = 0.75;
const SOFT_CJK_EM = 0.3;
const SOFT_LONG_EXTRA_EM = 0.45;
const LIFT_MS = 2000;
// Only fix drift bigger than this
const SLACK_MS = 200;
// Line's done, words settle back down <3
const FALL_MS = 700;
const FALL_EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const GLOW_FADE_MS = 300;
// Breaks this long get dots
export const BREAK_DOTS_MIN_MS = 7000;
const BREAK_FADE_MS = 350;

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

// Real letters (emoji stay whole)
const segmenter =
	typeof Intl !== "undefined" && "Segmenter" in Intl
		? new Intl.Segmenter(undefined, { granularity: "grapheme" })
		: null;
const graphemes = (text: string): string[] =>
	segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);

// Bouncy spring maths
const dampedOsc = (
	p0: number,
	v0: number,
	time: number,
	freq: number,
	damp = 0.9 * freq,
): number => {
	const omega = Math.sqrt(freq * freq - damp * damp);
	const decay = Math.exp(-damp * time);
	return (
		decay *
		(p0 * Math.cos(omega * time) + ((v0 + damp * p0) / omega) * Math.sin(omega * time))
	);
};

// Smooth 0 to 1 ramp
const critRamp = (time: number, settleS: number): number => {
	if (time <= 0) return 0;
	const phase = (2 * Math.PI * time) / Math.max(0.001, settleS);
	return 1 - (1 + phase) * Math.exp(-phase);
};

// Which letter animation a word gets
const glyphModeFor = (text: string, lenMs: number, background: boolean): GlyphMode => {
	if (RTL_SCRIPT.test(text)) return "still";
	const count = graphemes(text).length;
	if (HAN_KANA.test(text)) return count > 1 ? "climb" : "still";
	return !background && lenMs >= 1000 && count <= 7 ? "swell" : "still";
};

// Word lift keyframes (built once)
let liftCache: Keyframe[] | null = null;
const liftKeyframes = (): Keyframe[] => {
	liftCache ??= Array.from({ length: 65 }, (_, frame) => {
		const rise =
			frame === 64 ? 1 : 1 - dampedOsc(1, 0, ((LIFT_MS / 1000) * frame) / 64, Math.sqrt(14), 3.5);
		return {
			offset: frame / 64,
			transform: `translate3d(0, calc(var(--rl-kf-lift) * ${rise.toFixed(4)}), 0)`,
		};
	});
	return liftCache;
};

// Builds a word (splits letters when they animate)
export const buildMotionWord = (
	target: HTMLElement,
	syllables: MotionSyl[],
	background: boolean,
	opts: { sweep: boolean; rise: boolean },
): MotionWord | null => {
	if (syllables.length === 0) return null;
	const text = syllables
		.map((s) => s.el.textContent ?? "")
		.join("")
		.replace(/\s/g, "");
	const start = Math.min(...syllables.map((s) => s.start));
	const end = Math.max(start + 1, ...syllables.map((s) => s.end));
	const mode = opts.rise ? glyphModeFor(text, end - start, background) : "still";
	const pieces: HTMLElement[] = [];
	const letterBoxes: HTMLElement[] = [];
	const sylPieces: HTMLElement[][] = [];

	for (const syl of syllables) {
		const own: HTMLElement[] = [];
		sylPieces.push(own);
		if (mode === "still") {
			if (opts.sweep) {
				pieces.push(syl.el);
				syl.el.classList.add("rl-kf-piece");
			}
			continue;
		}
		const letters = graphemes(syl.el.textContent ?? "");
		syl.el.textContent = "";
		syl.el.classList.add("rl-kf-split");
		for (const letter of letters) {
			const wrap = document.createElement("span");
			wrap.className = "rl-kf-glyphbox";
			const ch = document.createElement("span");
			// Sweep piece or syllable slice
			ch.className = opts.sweep ? "rl-kf-glyph rl-kf-piece" : "rl-kf-glyph rl-kf-piece rl-kf-slice";
			ch.textContent = letter;
			ch.dataset.rlGlow = letter;
			wrap.appendChild(ch);
			syl.el.appendChild(wrap);
			letterBoxes.push(wrap);
			pieces.push(ch);
			own.push(ch);
		}
	}

	const count = graphemes(text).length;
	const cjk = HAN_KANA_SOFT.test(text);
	// Longer words get a softer edge
	const soft = cjk ? SOFT_CJK_EM : SOFT_EM + clamp((count - 6) / 10, 0, 1) * SOFT_LONG_EXTRA_EM;
	target.classList.add("rl-kf-word");
	if (mode !== "still") target.classList.add("rl-kf-glyphed");
	target.style.setProperty("--rl-kf-soft", `${soft.toFixed(3)}em`);

	return {
		target,
		syllables,
		pieces,
		letterBoxes,
		sylPieces,
		sylPhase: syllables.map(() => 0),
		sylAnims: syllables.map(() => []),
		mode,
		sweep: opts.sweep,
		rise: opts.rise,
		start,
		end,
		length: end - start,
		count,
		cjk,
		rtl: RTL_SCRIPT.test(text),
		phase: -1,
		lifted: false,
		sizes: null,
		anims: [],
	};
};

// No overlapping words
export const trimOverlaps = (words: MotionWord[]): void => {
	for (let i = 0; i < words.length - 1; i++) {
		const next = words[i + 1].start;
		if (next > words[i].start) words[i].end = Math.max(words[i].start + 1, Math.min(words[i].end, next));
	}
};

// Three dots for a break <3
export const makeBreakDots = (start: number, end: number): BreakDots => {
	const el = document.createElement("div");
	el.className = "rl-kf-break";
	const row = document.createElement("div");
	row.className = "rl-kf-dots";
	const dots: HTMLElement[] = [];
	for (let i = 0; i < 3; i++) {
		// Divs not spans (Tidal blurs spans)
		const dot = document.createElement("div");
		dot.className = "rl-kf-dot";
		row.appendChild(dot);
		dots.push(dot);
	}
	el.appendChild(row);
	return { el, dots, start, end, state: 0 };
};

// MARKER: Karaoke FX engine
//   Runs off the lyrics tick (playback clock)

export class KaraokeFx {
	private lines: MotionLine[] | null = null;
	private breaks: BreakDots[] = [];
	private live = new Set<number>();
	private running = new Map<Animation, number>(); // anim -> word start (ms)

	// Dots for these lyrics
	setBreaks(breaks: BreakDots[]): void {
		for (const brk of this.breaks) if (!breaks.includes(brk)) brk.el.remove();
		this.breaks = breaks;
	}

	// Every tick (whole song after a rebuild or scrub)
	update(lines: MotionLine[], nowMs: number, active: Set<number>, playing: boolean, scrubbed: boolean): void {
		const full = scrubbed || lines !== this.lines;
		if (lines !== this.lines) this.reset();
		this.lines = lines;

		if (full) {
			for (const line of lines) for (const word of line.sung ?? []) this.paintWord(word, nowMs, true);
			// Jumped, past lines just sit down
			lines.forEach((line, idx) => {
				if (!active.has(idx)) for (const word of line.sung ?? []) this.lower(word, false);
			});
		} else {
			for (const idx of this.live) {
				if (active.has(idx)) continue;
				this.paintLine(lines[idx], nowMs);
				for (const word of lines[idx]?.sung ?? []) this.lower(word, true);
			}
			for (const idx of active) this.paintLine(lines[idx], nowMs);
		}
		this.live = new Set(active);

		this.followClock(nowMs, playing);
		this.paintBreaks(nowMs);
	}

	dispose(): void {
		this.reset();
		this.setBreaks([]);
		this.lines = null;
	}

	private reset(): void {
		for (const anim of this.running.keys()) anim.cancel();
		this.running.clear();
		this.live.clear();
		if (!this.lines) return;
		for (const line of this.lines) for (const word of line.sung ?? []) word.anims = [];
	}

	private paintLine(line: MotionLine | undefined, nowMs: number): void {
		for (const word of line?.sung ?? []) this.paintWord(word, nowMs, false);
	}

	// Keep an animation on the playback clock
	private clockOn(word: MotionWord, anim: Animation, nowMs: number, onDone?: () => void): void {
		anim.currentTime = nowMs - word.start;
		this.running.set(anim, word.start);
		word.anims.push(anim);
		// Done = CSS holds it, free the layer
		anim.onfinish = () => {
			if (!word.anims.includes(anim)) return;
			if (onDone) onDone();
			else if ((anim as Animation & { rlLmEdge?: boolean }).rlLmEdge && word.phase === 1) this.setShade(word, 2);
			anim.cancel();
			this.running.delete(anim);
			word.anims = word.anims.filter((a) => a !== anim);
		};
	}

	// Drop lifted words from wherever they are
	private lower(word: MotionWord, glide: boolean): void {
		if (!word.target.classList.contains("rl-kf-raised")) return;
		const movers = word.target.classList.contains("rl-kf-glyphed") ? word.letterBoxes : [word.target];
		// Grab positions before stopping anything
		const froms = glide ? movers.map((el) => getComputedStyle(el).transform) : [];
		const glows = glide
			? word.letterBoxes.map((el) => Number(getComputedStyle(el, "::after").opacity) || 0)
			: [];

		// Stop the lift / grow / glow (wipes keep going)
		for (const anim of [...word.anims]) {
			const fx = anim.effect as KeyframeEffect | null;
			const moves = fx?.pseudoElement === "::after" || fx?.getKeyframes().some((k) => k.transform !== undefined);
			if (!moves) continue;
			anim.cancel();
			this.running.delete(anim);
			word.anims = word.anims.filter((a) => a !== anim);
		}
		this.setRaised(word, false);
		if (!glide) return;

		movers.forEach((el, i) => {
			if (!froms[i] || froms[i] === "none") return;
			this.untimed(word, el.animate([{ transform: froms[i] }, { transform: "none" }], { duration: FALL_MS, easing: FALL_EASE }));
		});
		word.letterBoxes.forEach((el, i) => {
			if (!(glows[i] > 0.01)) return;
			this.untimed(
				word,
				el.animate([{ opacity: glows[i] }, { opacity: 0 }], {
					duration: GLOW_FADE_MS,
					easing: "ease-out",
					pseudoElement: "::after",
				}),
			);
		});
	}

	// Runs on real time, not playback
	private untimed(word: MotionWord, anim: Animation): void {
		word.anims.push(anim);
		anim.onfinish = () => {
			anim.cancel();
			word.anims = word.anims.filter((a) => a !== anim);
		};
	}

	private haltWord(word: MotionWord): void {
		for (const anim of word.anims) {
			anim.cancel();
			this.running.delete(anim);
		}
		word.anims = [];
	}

	private paintWord(word: MotionWord, nowMs: number, jump: boolean): void {
		const sinceStart = nowMs - word.start;

		// Not sung yet
		if (sinceStart < 0) {
			if (word.phase === 0) return;
			this.haltWord(word);
			this.setShade(word, 0);
			word.sylPhase.fill(0);
			this.setRaised(word, false);
			return;
		}

		// Sweep
		if (nowMs >= word.end) {
			if (word.phase !== 2) {
				// Sweep done (lift keeps going)
				for (const anim of word.anims) {
					if ((anim as Animation & { rlLmEdge?: boolean }).rlLmEdge) {
						anim.cancel();
						this.running.delete(anim);
					}
				}
				word.anims = word.anims.filter((a) => a.playState !== "idle");
				this.setShade(word, 2);
				word.sylPhase.fill(2);
			}
		} else if (word.sweep) {
			if (word.phase !== 1) {
				this.setShade(word, 1);
				this.runEdge(word, nowMs);
			}
		} else if (word.pieces.length > 0) {
			word.phase = 1;
			this.paintSlices(word, nowMs);
		}

		// Lift / letters (once per start)
		if (word.rise && !word.lifted) {
			this.setRaised(word, true);
			if (word.mode === "still") {
				if (!jump || sinceStart < LIFT_MS) this.runLift(word, nowMs);
			} else {
				this.runGlyphs(word, nowMs);
			}
		}

		// All done, free the layers
		if (word.anims.length > 0 && word.anims.every((a) => a.playState === "finished")) this.haltWord(word);
	}

	private setShade(word: MotionWord, phase: 0 | 1 | 2): void {
		word.phase = phase;
		for (const piece of word.pieces) {
			piece.classList.toggle("rl-kf-wiping", phase === 1);
			piece.classList.toggle("rl-kf-lit", phase === 2);
			if (phase !== 1) {
				piece.style.removeProperty("background-size");
				piece.style.removeProperty("background-position");
			}
		}
	}

	private setRaised(word: MotionWord, lifted: boolean): void {
		word.lifted = lifted;
		word.target.classList.toggle("rl-kf-raised", lifted);
	}

	// Syllable wipe on split letters
	private paintSlices(word: MotionWord, nowMs: number): void {
		word.syllables.forEach((syl, i) => {
			const phase = nowMs < syl.start ? 0 : nowMs >= syl.end ? 2 : 1;
			if (word.sylPhase[i] === phase) return;
			word.sylPhase[i] = phase;
			for (const anim of word.sylAnims[i]) {
				anim.cancel();
				this.running.delete(anim);
			}
			word.anims = word.anims.filter((a) => !word.sylAnims[i].includes(a));
			word.sylAnims[i] = [];
			for (const ch of word.sylPieces[i]) this.shadeSlice(ch, phase);
			if (phase === 1) this.runSlice(word, i, nowMs);
		});
	}

	private shadeSlice(ch: HTMLElement, phase: 0 | 1 | 2): void {
		ch.classList.toggle("rl-kf-wiping", phase === 1);
		ch.classList.toggle("rl-kf-lit", phase === 2);
		if (phase !== 1) {
			ch.style.removeProperty("background-size");
			ch.style.removeProperty("background-position");
		}
	}

	// Each letter shows its slice of the wipe
	private runSlice(word: MotionWord, i: number, nowMs: number): void {
		const syl = word.syllables[i];
		const letters = word.sylPieces[i];
		const widths = letters.map((ch) => Number.parseFloat(getComputedStyle(ch).width) || 0);
		const W = widths.reduce((a, b) => a + b, 0);
		if (!letters.length || W <= 0) {
			for (const ch of letters) this.shadeSlice(ch, 2);
			return;
		}
		const fontSize = Number.parseFloat(getComputedStyle(letters[0]).fontSize) || 16;
		const softEm = Number.parseFloat(getComputedStyle(syl.el).getPropertyValue("--rl-wipe-feather")) || 0.75;
		const f = softEm * fontSize;
		let offset = 0;
		letters.forEach((ch, k) => {
			const o = offset;
			offset += widths[k];
			const anim = ch.animate(
				[
					{
						backgroundSize: `${f}px 100%, 0px 100%, 100% 100%`,
						backgroundPosition: `${-f / 2 - o}px 0%, ${-o}px 0%, 0px 0%`,
					},
					{
						backgroundSize: `${f}px 100%, ${W}px 100%, 100% 100%`,
						backgroundPosition: `${W - f / 2 - o}px 0%, ${-o}px 0%, 0px 0%`,
					},
				],
				{
					duration: Math.max(1, syl.end - syl.start),
					delay: syl.start - word.start,
					easing: "linear",
					fill: "both",
				},
			);
			word.sylAnims[i].push(anim);
			this.clockOn(word, anim, nowMs, () => this.shadeSlice(ch, 2));
		});
	}

	// Measure pieces once (on screen)
	private layoutOf(word: MotionWord): MotionWord["sizes"] {
		if (word.sizes) return word.sizes;
		const pieces: Piece[] = [];
		const widths: number[] = [];
		let width = 0;
		for (const syl of word.syllables) {
			const parts = syl.el.classList.contains("rl-kf-split")
				? Array.from(syl.el.querySelectorAll<HTMLElement>(".rl-kf-glyph"))
				: [syl.el];
			let sylWidth = 0;
			for (const el of parts) {
				const style = getComputedStyle(el);
				const w = Number.parseFloat(style.width);
				if (!Number.isFinite(w) || w <= 0) continue;
				pieces.push({ el, width: w, offset: width, fontSize: Number.parseFloat(style.fontSize) || 16 });
				width += w;
				sylWidth += w;
			}
			widths.push(sylWidth);
		}
		if (width <= 0) return null;
		word.sizes = { pieces, widths, width };
		return word.sizes;
	}

	// One soft edge across the whole word
	private runEdge(word: MotionWord, nowMs: number): void {
		const lay = this.layoutOf(word);
		if (!lay) {
			this.setShade(word, 2);
			return;
		}
		const { start, end } = word;
		const duration = Math.max(1, end - start);
		const W = lay.width;

		const marks: Array<{ offset: number; filled: number }> = [{ offset: 0, filled: 0 }];
		let lastEnd = start;
		let filled = 0;
		word.syllables.forEach((syl, i) => {
			const s = clamp(syl.start, lastEnd, end);
			const e = clamp(syl.end, s, end);
			if (s > lastEnd) marks.push({ offset: (s - start) / duration, filled });
			filled += lay.widths[i] ?? 0;
			marks.push({ offset: (e - start) / duration, filled });
			lastEnd = e;
		});
		marks.push({ offset: 1, filled: W });

		for (const { el, width, offset, fontSize } of lay.pieces) {
			const softEm = Number.parseFloat(getComputedStyle(el).getPropertyValue("--rl-kf-soft")) || SOFT_EM;
			const soft = softEm * fontSize;
			el.classList.toggle("rl-kf-rtl", word.rtl);
			el.style.backgroundSize = `calc(${W / fontSize}em + ${softEm}em) 100%`;
			const frames = marks.map((stop) => {
				const front = stop.filled - soft * (1 - stop.filled / W);
				const x = word.rtl ? width + offset - front - soft : -offset - W + front;
				return { offset: stop.offset, backgroundPosition: `${(x / fontSize).toFixed(4)}em 0%` };
			});
			el.style.backgroundPosition = frames[0].backgroundPosition;
			const anim = el.animate(frames, { duration, easing: "linear", fill: "forwards" }) as Animation & {
				rlLmEdge?: boolean;
			};
			anim.rlLmEdge = true;
			this.clockOn(word, anim, nowMs);
		}
	}

	private runLift(word: MotionWord, nowMs: number): void {
		const anim = word.target.animate(liftKeyframes(), {
			duration: LIFT_MS,
			easing: "linear",
			fill: "both",
		});
		this.clockOn(word, anim, nowMs);
	}

	// Letters rise in turn (long notes grow + glow <3)
	private runGlyphs(word: MotionWord, nowMs: number): void {
		const count = word.letterBoxes.length;
		if (!count) return;
		const cjk = word.mode === "climb";
		const duration = Math.max(0.001, word.length / 1000);
		const stepMs = ((duration * 1000) / count) * (cjk ? 0.4 : 0.35);
		const spacingMs = cjk ? Math.min(stepMs, 50, 200 / count) : Math.min(stepMs, 350);
		const holdS = (2 * duration) / count;
		const settleS = Math.min(3, duration);
		const swellAmt = cjk ? 0 : clamp(duration - 1, 0, 1);
		const shine = cjk ? 0 : 0.45 * clamp((duration - 1) / 0.5, 0, 1);
		const runS = Math.max(holdS + settleS * 2, cjk ? 3 : 0);
		// Already over, CSS has it
		if (nowMs - word.start >= runS * 1000 + count * spacingMs) return;

		word.letterBoxes.forEach((wrap, index) => {
			const frames: Keyframe[] = Array.from({ length: 61 }, (_, frame) => {
				const time = (runS * frame) / 60;
				const finished = frame === 60;
				let rise = cjk
					? 1 - dampedOsc(1, 0, time, Math.sqrt(14), 3.5)
					: critRamp(time, settleS);
				if (finished) rise = 1;
				const bump = finished
					? 0
					: critRamp(time, settleS) * (1 - critRamp(time - holdS, settleS));
				const x = (index - (count - 1) / 2) * 0.5 * 0.1 * swellAmt * bump;
				const lift = 2.5 * swellAmt * bump;
				return {
					offset: frame / 60,
					transform: `translate(${x.toFixed(4)}em, calc(var(--rl-kf-lift) * ${rise.toFixed(4)} - ${lift.toFixed(3)}px)) scale(${(1 + 0.1 * swellAmt * bump).toFixed(4)})`,
				};
			});
			const timing: KeyframeAnimationOptions = {
				duration: runS * 1000,
				delay: (index + 1) * spacingMs,
				easing: "linear",
				fill: "both",
			};
			this.clockOn(word, wrap.animate(frames, timing), nowMs);

			if (shine > 0) {
				wrap.setAttribute("data-letter", wrap.textContent ?? "");
				const shineAnim = wrap.animate(
					[
						{ offset: 0, opacity: 0 },
						{ offset: 0.15, opacity: 0.8 * shine },
						{ offset: 0.3, opacity: shine },
						{ offset: 0.6, opacity: 0.3 * shine },
						{ offset: 1, opacity: 0 },
					],
					{ ...timing, fill: "forwards", pseudoElement: "::after" },
				);
				this.clockOn(word, shineAnim, nowMs);
			}
		});
	}

	// Follow pauses, seeks and drift
	private followClock(nowMs: number, playing: boolean): void {
		for (const [anim, clockStart] of this.running) {
			if (anim.playState === "idle") {
				this.running.delete(anim);
				continue;
			}
			const expected = nowMs - clockStart;
			if (!playing) {
				if (anim.playState !== "paused") anim.pause();
				if (Math.abs(Number(anim.currentTime) - expected) > 1) anim.currentTime = expected;
				continue;
			}
			if (anim.playState === "paused") {
				anim.currentTime = expected;
				anim.play();
			} else if (Math.abs(Number(anim.currentTime) - expected) > SLACK_MS) {
				anim.currentTime = expected;
			}
		}
	}

	// Dots fill up then fade out
	private paintBreaks(nowMs: number): void {
		for (const brk of this.breaks) {
			const leaveAt = brk.end - BREAK_FADE_MS;
			const state = nowMs >= brk.start && nowMs < leaveAt ? 1 : nowMs >= leaveAt && nowMs < brk.end ? 2 : 0;
			if (state !== brk.state) {
				// Only fade out if it was showing
				const shown = state === 2 && brk.state !== 1 ? 0 : state;
				brk.state = shown as BreakDots["state"];
				brk.el.classList.toggle("rl-kf-break-on", shown === 1);
				brk.el.classList.toggle("rl-kf-break-off", shown === 2);
			}
			if (brk.state !== 1) continue;
			const filled = clamp((nowMs - brk.start) / Math.max(1, leaveAt - brk.start), 0, 1);
			brk.dots.forEach((dot, i) => {
				dot.style.opacity = (0.25 + 0.75 * clamp(filled * 3 - i, 0, 1)).toFixed(3);
			});
		}
	}
}
