// Based on visiuun's DJ cover transitions <3 (github.com/visiuun/tidaluna-plugins)

// MARKER: Backdrop Wave
//   Wave swap for kawarp's crossfade <3

import type { Kawarp } from "@kawarp/core";

// kawarp's default crossfade (ms)
export const KAWARP_BLEND_MS = 1000;

// Same as kawarp's
const KAWARP_VS = `
  attribute vec2 a_position;
  attribute vec2 a_texCoord;
  varying vec2 v_texCoord;
  void main() {
    gl_Position = vec4(a_position, 0.0, 1.0);
    v_texCoord = a_texCoord;
  }
`;

// Ease kawarp's linear blend (softer line, it's blurry)
const BACKDROP_WAVE_FS = `
  precision highp float;
  uniform sampler2D u_oldBlur;
  uniform sampler2D u_newBlur;
  uniform float u_amount;
  uniform float u_clock;
  varying vec2 v_texCoord;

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

  void main() {
    vec2 uv = v_texCoord;
    float lin = clamp(u_amount, 0.0, 1.0);
    float eased = lin * lin * (3.0 - 2.0 * lin);
    float busy = step(0.002, eased) * step(eased, 0.998);
    float w = uv.x * 0.74 + uv.y * 0.26 + sin(uv.y * 7.0 + u_clock * 1.7) * 0.045 + (octaves(uv * 3.0 + vec2(0.0, u_clock * 0.08)) - 0.47) * 0.16;
    float gap = w - mix(-0.2, 1.2, eased);
    float side = smoothstep(-0.03, 0.03, gap);
    float bulge = exp(-abs(gap) * 9.0) * busy;
    float wiggle = sin(gap * 70.0 - u_clock * 5.0) * exp(-abs(gap) * 7.0) * busy;
    vec2 shove = vec2(0.74, 0.26) * (bulge * 0.07 + wiggle * 0.018);
    vec4 before = texture2D(u_oldBlur, uv + shove);
    vec4 after = texture2D(u_newBlur, uv - shove);
    vec4 shade = mix(after, before, side);
    shade.rgb *= 1.0 + wiggle * 0.18;
    shade.rgb += exp(-abs(gap) * 30.0) * 0.12 * busy;
    gl_FragColor = shade;
  }
`;

type BlendUniforms = {
	texture1: WebGLUniformLocation | null;
	texture2: WebGLUniformLocation | null;
	blend: WebGLUniformLocation | null;
};

// kawarp privates (plain fields in 1.2.0)
type KawarpInternals = {
	gl?: WebGLRenderingContext;
	blendProgram?: WebGLProgram;
	uniforms?: { blend?: BlendUniforms };
	attribs?: { position: number; texCoord: number };
	isTransitioning?: boolean;
	transitionStartTime?: number;
};

export interface BackdropWave {
	program: WebGLProgram;
	time: WebGLUniformLocation | null;
	// kawarp's own blend (put back on remove)
	stock: { program: WebGLProgram; uniforms: BlendUniforms };
}

const buildShader = (
	gl: WebGLRenderingContext,
	type: number,
	src: string,
): WebGLShader => {
	const shader = gl.createShader(type);
	if (!shader) throw new Error("createShader failed");
	gl.shaderSource(shader, src);
	gl.compileShader(shader);
	if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
		const log = gl.getShaderInfoLog(shader);
		gl.deleteShader(shader);
		throw new Error(`wave shader: ${log}`);
	}
	return shader;
};

// Swap in the wave (null = plain fade)
export const mountBackdropWave = (engine: Kawarp): BackdropWave | null => {
	const k = engine as unknown as KawarpInternals;
	const { gl, blendProgram, uniforms, attribs } = k;
	if (!gl || !blendProgram || !uniforms?.blend || !attribs) return null;
	if (attribs.position < 0 || attribs.texCoord < 0) return null;
	let program: WebGLProgram | null = null;
	try {
		program = gl.createProgram();
		if (!program) return null;
		const vs = buildShader(gl, gl.VERTEX_SHADER, KAWARP_VS);
		const fs = buildShader(gl, gl.FRAGMENT_SHADER, BACKDROP_WAVE_FS);
		gl.attachShader(program, vs);
		gl.attachShader(program, fs);
		// Attribute locations have to match kawarp's
		gl.bindAttribLocation(program, attribs.position, "a_position");
		gl.bindAttribLocation(program, attribs.texCoord, "a_texCoord");
		gl.linkProgram(program);
		gl.deleteShader(vs);
		gl.deleteShader(fs);
		if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
			throw new Error(`wave link: ${gl.getProgramInfoLog(program)}`);
		}
	} catch {
		if (program) gl.deleteProgram(program);
		return null;
	}
	const wave: BackdropWave = {
		program,
		time: gl.getUniformLocation(program, "u_clock"),
		stock: { program: blendProgram, uniforms: uniforms.blend },
	};
	k.blendProgram = program;
	uniforms.blend = {
		texture1: gl.getUniformLocation(program, "u_oldBlur"),
		texture2: gl.getUniformLocation(program, "u_newBlur"),
		blend: gl.getUniformLocation(program, "u_amount"),
	};
	return wave;
};

// Put kawarp's crossfade back
export const unmountBackdropWave = (engine: Kawarp, wave: BackdropWave): void => {
	const k = engine as unknown as KawarpInternals;
	if (k.uniforms) k.uniforms.blend = wave.stock.uniforms;
	k.blendProgram = wave.stock.program;
	k.gl?.deleteProgram(wave.program);
};

// Crossfade length past kawarp's 5s cap
export const setTransitionMs = (engine: Kawarp, ms: number): void => {
	const k = engine as unknown as { _transitionDuration?: number };
	if (typeof k._transitionDuration === "number") k._transitionDuration = Math.max(0, ms);
	else engine.transitionDuration = ms;
};

// Wave clock, before each frame
export const stepBackdropWave = (engine: Kawarp, wave: BackdropWave, now: number): void => {
	const k = engine as unknown as KawarpInternals;
	if (!k.gl || !k.isTransitioning || wave.time === null) return;
	k.gl.useProgram(wave.program);
	k.gl.uniform1f(wave.time, (now - (k.transitionStartTime ?? now)) / 1000);
};
