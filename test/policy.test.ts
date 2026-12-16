import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { applyPolicy, DEFAULT_POLICY, loadPolicy } from "../src/policy.ts";

describe("policy", () => {
	it("defaults match the decisions for v1", () => {
		expect(DEFAULT_POLICY).toEqual({
			merge: "user",
			userPosts: "via-coordinator",
			stallTriage: "shortcut",
			maxActiveTurns: 2,
			maxWorkers: 3,
			board: { wake: ["mention"] },
			warnMinutes: 10,
			finalMinutes: 3,
			keepGoing: false,
		});
	});

	it("validates board rules and run timing", () => {
		const warnings: string[] = [];
		const p = applyPolicy(
			{ ...DEFAULT_POLICY },
			{
				board: { maxLen: 4000, minPostGapS: 5, maxPosts: 40, wake: ["mention", "thread", "channel"], bogus: 1 },
				timeLimitMinutes: 60,
				keepGoing: true,
				warnMinutes: -1,
			},
			"swarm.json",
			(m) => warnings.push(m),
		);
		expect(p.board).toEqual({ maxLen: 4000, minPostGapS: 5, maxPosts: 40, wake: ["mention", "thread", "channel"] });
		expect(p.timeLimitMinutes).toBe(60);
		expect(p.keepGoing).toBe(true);
		expect(p.warnMinutes).toBe(10);
		expect(warnings).toEqual([
			"swarm.json: unknown key board.bogus",
			"swarm.json: warnMinutes must be a positive number",
		]);
		const bad: string[] = [];
		expect(applyPolicy({ ...DEFAULT_POLICY }, { board: { wake: ["shout"] } }, "x", (m) => bad.push(m)).board).toEqual({
			wake: ["mention"],
		});
		expect(bad).toEqual(["x: board.wake must list some of mention, thread, channel"]);
	});

	it("applies valid overrides and reports bad ones", () => {
		const warnings: string[] = [];
		const p = applyPolicy(
			{ ...DEFAULT_POLICY },
			{
				merge: "coordinator",
				stallTriage: "sometimes",
				maxActiveTurns: 0,
				maxWorkers: 2,
				swarmModel: " vllm/qwen4-35b-a3b ",
				budgetUsd: 2,
				extra: 1,
			},
			"test",
			(m) => warnings.push(m),
		);
		expect(p.merge).toBe("coordinator");
		expect(p.stallTriage).toBe("shortcut");
		expect(p.maxActiveTurns).toBe(2);
		expect(p.maxWorkers).toBe(2);
		expect(p.swarmModel).toBe("vllm/qwen4-35b-a3b");
		expect(p.budgetUsd).toBe(2);
		expect(warnings).toHaveLength(3);
		const badWorkers: string[] = [];
		const badModel: string[] = [];
		expect(applyPolicy({ ...DEFAULT_POLICY }, { maxWorkers: 0 }, "x", (m) => badWorkers.push(m)).maxWorkers).toBe(3);
		expect(badWorkers).toEqual(["x: maxWorkers must be an integer ≥ 1"]);
		expect(
			applyPolicy({ ...DEFAULT_POLICY }, { swarmModel: "  " }, "x", (m) => badModel.push(m)).swarmModel,
		).toBeUndefined();
		expect(badModel).toEqual(["x: swarmModel must be a non-empty model id"]);
	});

	it("layers the project file over the personal file", () => {
		const home = mkdtempSync(join(tmpdir(), "swarm-home-"));
		const cwd = mkdtempSync(join(tmpdir(), "swarm-cwd-"));
		mkdirSync(join(home, ".pi", "agent"), { recursive: true });
		mkdirSync(join(cwd, ".pi"), { recursive: true });
		writeFileSync(
			join(home, ".pi", "agent", "swarm.json"),
			JSON.stringify({ merge: "coordinator", maxActiveTurns: 3, maxWorkers: 4, swarmModel: "vllm/qwen4-35b-a3b" }),
		);
		writeFileSync(join(cwd, ".pi", "swarm.json"), JSON.stringify({ userPosts: "direct", maxActiveTurns: 4 }));
		const p = loadPolicy(cwd, () => {}, home);
		expect(p).toMatchObject({
			merge: "coordinator",
			userPosts: "direct",
			maxActiveTurns: 4,
			maxWorkers: 4,
			swarmModel: "vllm/qwen4-35b-a3b",
		});
	});

	it("survives malformed JSON", () => {
		const cwd = mkdtempSync(join(tmpdir(), "swarm-cwd-"));
		mkdirSync(join(cwd, ".pi"), { recursive: true });
		writeFileSync(join(cwd, ".pi", "swarm.json"), "{nope");
		const warnings: string[] = [];
		expect(loadPolicy(cwd, (m) => warnings.push(m), cwd)).toEqual(DEFAULT_POLICY);
		expect(warnings).toHaveLength(1);
	});
});
