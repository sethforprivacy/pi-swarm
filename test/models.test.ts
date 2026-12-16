import { describe, expect, it } from "vitest";
import { type ModelContext, modelChoices, modelMention, resolveModelSpec } from "../src/models.ts";

const session = {
	id: "Qwen/Qwen3.8-27B:wafer",
	provider: "huggingface",
	contextWindow: 262_144,
	maxTokens: 32_768,
	cost: { input: 0.06, output: 1.96 },
};
const qwen = {
	id: "qwen4-35b-a3b",
	provider: "vllm",
	contextWindow: 1_048_576,
	maxTokens: 65_536,
	cost: { input: 0, output: 0 },
};
const deepseek = {
	id: "deepseek-v4.1-flash",
	provider: "vllm",
	contextWindow: 1_048_576,
	maxTokens: 32_768,
	cost: { input: 0, output: 0 },
};
const duplicate = { id: "qwen4-35b-a3b", provider: "other" };
const ctx: ModelContext = {
	model: session,
	modelRegistry: { getAvailable: () => [session, qwen, deepseek] },
	scopedModels: [{ model: qwen }, { model: deepseek }],
};

describe("swarm model lookup", () => {
	it("resolves provider/model, bare and case-insensitive specs", () => {
		expect(resolveModelSpec(ctx, "vllm/qwen4-35b-a3b")).toEqual(qwen);
		expect(resolveModelSpec(ctx, "vllm/deepseek-v4.1-flash")).toEqual(deepseek);
		expect(resolveModelSpec(ctx, "Qwen/Qwen3.8-27B:wafer")).toEqual(session);
		expect(resolveModelSpec(ctx, "qwen4-35b-a3b")).toEqual(qwen);
		expect(resolveModelSpec(ctx, "VLLM/QWEN4-35B-A3B")).toEqual(qwen);
		const duplicateCtx: ModelContext = {
			model: session,
			modelRegistry: { getAvailable: () => [qwen, duplicate] },
		};
		expect(resolveModelSpec(duplicateCtx, "qwen4-35b-a3b")).toBeUndefined(); // ambiguous across providers
		expect(resolveModelSpec(ctx, "nope")).toBeUndefined();
	});

	it("prefers the session's provider for a bare id shared across providers", () => {
		const both: ModelContext = {
			model: { id: "local", provider: "vllm" },
			modelRegistry: {
				getAvailable: () => [
					{ id: "local", provider: "vllm" },
					{ id: "local", provider: "other" },
				],
			},
		};
		expect(resolveModelSpec(both, "local")?.provider).toBe("vllm");
	});

	it("finds a model named in the goal prompt, preferring the longest match", () => {
		expect(modelMention("Build a tool; run the workers on qwen4-35b-a3b please", ctx)).toEqual(qwen);
		expect(modelMention("Use vllm/deepseek-v4.1-flash to review", ctx)).toEqual(deepseek);
		expect(modelMention("Use qwen4-35b-a3b and deepseek-v4.1-flash for two panels", ctx)).toEqual(deepseek);
		expect(modelMention("just build the thing", ctx)).toBeUndefined();
		const tie: ModelContext = {
			modelRegistry: {
				getAvailable: () => [
					{ id: "alpha-model", provider: "p" },
					{ id: "bravo-model", provider: "p" },
				],
			},
		};
		expect(modelMention("alpha-model or bravo-model", tie)).toBeUndefined();
	});

	it("offers the session's scoped models first, else every available model", () => {
		expect(modelChoices(ctx)).toEqual([qwen, deepseek]);
		const all: ModelContext = { ...ctx, scopedModels: [] };
		expect(modelChoices(all)).toEqual([session, qwen, deepseek]);
	});
});
