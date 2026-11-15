// MARKER: Bracket marks
//   (text) / [text] = adlibs, {text} = second singer <3

import type { WordLine, WordTiming } from "./api";

const OPEN = "([{";
const CLOSE = ")]}";
const MARKS = /[()[\]{}]/g;
const HAS_MARK = /[()[\]{}]/;

const strip = (s: string): string => s.replace(MARKS, "");

// Cut a string so marks only sit at piece edges
const cutAtMarks = (text: string): string[] => {
	const pieces: string[] = [];
	let from = 0;
	for (let i = 0; i < text.length; i++) {
		if (OPEN.includes(text[i]) && i > from) {
			pieces.push(text.slice(from, i));
			from = i;
		}
		if (CLOSE.includes(text[i])) {
			// Spaces after a close stay with it
			let end = i + 1;
			while (text[end] === " ") end++;
			if (end < text.length) {
				pieces.push(text.slice(from, end));
				from = end;
				i = end - 1;
			}
		}
	}
	pieces.push(text.slice(from));
	return pieces.filter((p) => p.length > 0);
};

// Split a syllable at its marks (time shared by length)
const splitSyllable = (syl: WordTiming): WordTiming[] => {
	const pieces = cutAtMarks(syl.text);
	if (pieces.length < 2) return [syl];
	// Romanized only kept if it cuts the same way
	const cut = syl.romanized ? cutAtMarks(syl.romanized) : null;
	const roman = cut && cut.length === pieces.length ? cut : null;
	const total = pieces.reduce((n, p) => n + p.length, 0);
	let at = syl.time;
	return pieces.map((text, i) => {
		const duration = i === pieces.length - 1 ? syl.time + syl.duration - at : Math.round((syl.duration * text.length) / total);
		const piece: WordTiming = { ...syl, text, time: at, duration: Math.max(1, duration), romanized: roman?.[i] };
		at += duration;
		return piece;
	});
};

interface Marked {
	syl: WordTiming;
	braced: boolean;
}

// Walk the line, flag bracket bits, drop the marks
const markLine = (line: WordLine): Marked[] => {
	const out: Marked[] = [];
	let paren = 0;
	let brace = 0;
	for (const syl of (line.syllabus ?? []).flatMap(splitSyllable)) {
		const t = syl.text;
		const opensP = (t.match(/[([]/g) ?? []).length;
		const closesP = (t.match(/[)\]]/g) ?? []).length;
		const opensB = (t.match(/\{/g) ?? []).length;
		const closesB = (t.match(/\}/g) ?? []).length;
		const bg = syl.isBackground || paren > 0 || opensP > 0;
		const braced = brace > 0 || opensB > 0;
		paren = Math.max(0, paren + opensP - closesP);
		brace = Math.max(0, brace + opensB - closesB);

		const text = strip(t);
		if (!text.trim()) {
			// Just a mark: keep its word gap on the last bit
			const last = out[out.length - 1];
			if (last && /\s$/.test(t) && !/\s$/.test(last.syl.text)) last.syl = { ...last.syl, text: `${last.syl.text} ` };
			continue;
		}
		out.push({
			syl: { ...syl, text, isBackground: bg, romanized: syl.romanized ? strip(syl.romanized) : syl.romanized },
			braced,
		});
	}
	return out;
};

const lineFrom = (base: WordLine, syls: WordTiming[], key: string, secondSinger: boolean, keepTranslation: boolean): WordLine => {
	const start = Math.min(...syls.map((s) => s.time));
	const end = Math.max(...syls.map((s) => s.time + s.duration));
	const text = syls
		.map((s) => s.text)
		.join("")
		.trim();
	const romanized = syls.every((s) => s.romanized)
		? syls
				.map((s) => s.romanized)
				.join("")
				.trim()
		: base.romanized
			? strip(base.romanized).trim()
			: undefined;
	return {
		...base,
		text,
		romanized,
		startTime: start / 1000,
		endTime: end / 1000,
		duration: (end - start) / 1000,
		syllabus: syls,
		element: { ...base.element, key },
		translation: keepTranslation ? base.translation : null,
		translationSyllabus: keepTranslation ? base.translationSyllabus : undefined,
		secondSinger: secondSinger || undefined,
	};
};

// New lines, the API's stay untouched (cached)
export const applyBracketMarks = (data: WordLine[]): WordLine[] =>
	data.flatMap((line) => {
		if (!HAS_MARK.test((line.syllabus ?? []).map((s) => s.text).join(""))) return [line];
		const marked = markLine(line);
		if (marked.length === 0) return [];

		// Braces split the line into runs (each its own line)
		const runs: Marked[][] = [];
		for (const m of marked) {
			const run = runs[runs.length - 1];
			if (run && run[0].braced === m.braced) run.push(m);
			else runs.push([m]);
		}
		// Translation stays on the main run
		const main = Math.max(0, runs.findIndex((r) => !r[0].braced));
		return runs.map((run, i) =>
			lineFrom(
				line,
				run.map((m) => m.syl),
				runs.length > 1 ? `${line.element.key}-${i}` : line.element.key,
				run[0].braced,
				i === main,
			),
		);
	});
