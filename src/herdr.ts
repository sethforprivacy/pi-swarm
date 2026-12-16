// Herdr desktop app terminal status (OSC 7501). While a swarm is running the Pi session should
// read as working even between coordinator turns, and finish once when the run ends instead of
// pinging on every coordinator wake/worker handoff.

/** True when this is a TUI session inside Herdr desktop (herdr-core), where program status is shown. */
export function herdrTui(mode: string | undefined, env: NodeJS.ProcessEnv = process.env): boolean {
	return mode === "tui" && Boolean(env.HC_TERMINAL_SOCKET || env.HC_TERMINAL_ID);
}

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const STATUS_PREFIX = `${ESC}]7501;`;
const STATE_FIELD = /(^|:)state=([^:]*)/;

/** Format a Pi program status report (same OSC 7501 shape Pi itself emits). */
export const programStatus = (state: "working" | "done" | "idle" | "clear"): string =>
	`${STATUS_PREFIX}state=${state}:app=pi${ESC}\\`;

/**
 * While a swarm is active, keep the terminal status `working`: rewrite Pi's per-turn `done` /
 * `idle` / `error` reports to `working` so Herdr shows the session working while workers run and
 * doesn't sound a finished notification on every coordinator turn. Blocked dialogs, working, clear
 * and all non-status output pass through unchanged.
 */
export function rewriteProgramStatus(chunk: string, active: boolean): string {
	if (!active || !chunk.includes(STATUS_PREFIX)) return chunk;
	let out = "";
	let i = 0;
	while (i < chunk.length) {
		const start = chunk.indexOf(STATUS_PREFIX, i);
		if (start < 0) {
			out += chunk.slice(i);
			break;
		}
		out += chunk.slice(i, start);
		const bodyStart = start + STATUS_PREFIX.length;
		const bel = chunk.indexOf(BEL, bodyStart);
		const st = chunk.indexOf(`${ESC}\\`, bodyStart);
		let bodyEnd: number;
		let term: string;
		if (bel >= 0 && (st < 0 || bel < st)) {
			bodyEnd = bel;
			term = BEL;
		} else if (st >= 0) {
			bodyEnd = st;
			term = `${ESC}\\`;
		} else {
			out += chunk.slice(start);
			break;
		}
		const body = chunk.slice(bodyStart, bodyEnd);
		const m = STATE_FIELD.exec(body);
		const state = m?.[2];
		if (m && state !== "working" && state !== "blocked" && state !== "clear") {
			out += `${STATUS_PREFIX}${body.replace(/(^|:)state=[^:]*/, "$1state=working")}${term}`;
		} else {
			out += chunk.slice(start, bodyEnd) + term;
		}
		i = bodyEnd + term.length;
	}
	return out;
}

/** Wrap a stdout write function so OSC 7501 status reports are rewritten while `getActive()` is true. */
export function wrapStdoutWrite(
	write: typeof process.stdout.write,
	getActive: () => boolean,
): typeof process.stdout.write {
	const wrapped = (chunk: unknown, encoding?: unknown, callback?: unknown): boolean => {
		if (typeof encoding === "function") {
			callback = encoding;
			encoding = undefined;
		}
		if (getActive()) {
			if (typeof chunk === "string") chunk = rewriteProgramStatus(chunk, true);
			else if (Buffer.isBuffer(chunk) && chunk.includes(Buffer.from("\x1b]7501;"))) {
				const text = chunk.toString("utf8");
				const next = rewriteProgramStatus(text, true);
				if (next !== text) chunk = Buffer.from(next, "utf8");
			}
		}
		const w = write as unknown as (...args: unknown[]) => boolean;
		if (callback !== undefined) return w(chunk, encoding, callback);
		if (encoding !== undefined) return w(chunk, encoding);
		return w(chunk);
	};
	return wrapped as unknown as typeof process.stdout.write;
}

/** Install the status filter on process.stdout; returns an idempotent restore function. */
export function installProgramStatusFilter(getActive: () => boolean): () => void {
	const original = process.stdout.write;
	const wrapped = wrapStdoutWrite(original.bind(process.stdout), getActive);
	process.stdout.write = wrapped;
	return () => {
		if (process.stdout.write === wrapped) process.stdout.write = original;
	};
}
