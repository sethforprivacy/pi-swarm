import { describe, expect, it } from "vitest";
import { herdrTui, programStatus, rewriteProgramStatus, wrapStdoutWrite } from "../src/herdr.ts";

const ST = "\x1b\\";
const status = (body: string) => `\x1b]7501;${body}${ST}`;

describe("Herdr desktop program status", () => {
	it("is only active in a TUI inside Herdr desktop (herdr-core)", () => {
		expect(herdrTui("tui", { HC_TERMINAL_SOCKET: "/tmp/hc.sock" })).toBe(true);
		expect(herdrTui("tui", { HC_TERMINAL_ID: "t55" })).toBe(true);
		expect(herdrTui("rpc", { HC_TERMINAL_SOCKET: "/tmp/hc.sock" })).toBe(false);
		expect(herdrTui("tui", {})).toBe(false);
	});

	it("keeps working through per-turn done/idle reports, and passes blocked and other output", () => {
		const done = status("state=done:app=pi");
		const idle = status("state=idle:app=pi");
		const blocked = status("state=blocked:app=pi:kind=permission:msg=Trust");
		const working = status("state=working:app=pi");
		const text = "normal terminal output";
		expect(rewriteProgramStatus(done, true)).toBe(status("state=working:app=pi"));
		expect(rewriteProgramStatus(idle, true)).toBe(status("state=working:app=pi"));
		expect(rewriteProgramStatus(status("state=error:app=pi:msg=boom"), true)).toBe(
			status("state=working:app=pi:msg=boom"),
		);
		expect(rewriteProgramStatus(blocked, true)).toBe(blocked);
		expect(rewriteProgramStatus(working, true)).toBe(working);
		expect(rewriteProgramStatus(status("state=clear:app=pi"), true)).toBe(status("state=clear:app=pi"));
		expect(rewriteProgramStatus(text, true)).toBe(text);
		expect(rewriteProgramStatus(done, false)).toBe(done);
		expect(programStatus("working")).toBe(working);
	});

	it("wraps stdout writes and restores cleanly", () => {
		const writes: unknown[] = [];
		const fake = ((chunk: unknown, encoding?: unknown, callback?: unknown) => {
			writes.push(chunk);
			const cb = typeof encoding === "function" ? encoding : callback;
			if (typeof cb === "function") cb();
			return true;
		}) as unknown as typeof process.stdout.write;
		let active = false;
		const wrapped = wrapStdoutWrite(fake, () => active);
		wrapped(status("state=done:app=pi"));
		wrapped("hello");
		active = true;
		wrapped(status("state=done:app=pi"));
		wrapped(Buffer.from(status("state=idle:app=pi")));
		wrapped(status("state=blocked:app=pi"));
		expect(writes).toEqual([
			status("state=done:app=pi"),
			"hello",
			status("state=working:app=pi"),
			Buffer.from(status("state=working:app=pi")),
			status("state=blocked:app=pi"),
		]);
	});
});
