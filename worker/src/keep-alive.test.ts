import { afterEach, describe, expect, it, vi } from "vitest";
import { KEEP_ALIVE_QUERY, pingVectorIndex } from "./keep-alive";

const env = {
	UPSTASH_VECTOR_REST_URL: "https://vector.test",
	UPSTASH_VECTOR_REST_TOKEN: "test-vector-token"
};

afterEach(() => vi.restoreAllMocks());

describe("pingVectorIndex", () => {
	it("sends one top-1 text query to the configured index", async () => {
		const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ result: [{ id: "a", score: 0.9 }] }), {
				status: 200
			})
		);

		await expect(pingVectorIndex(env)).resolves.toBe(1);

		expect(fetchSpy).toHaveBeenCalledTimes(1);
		const [url, init] = fetchSpy.mock.calls[0]!;
		expect(String(url)).toContain("https://vector.test/query-data");
		const body = JSON.parse(String((init as RequestInit).body));
		expect(body).toMatchObject({ data: KEEP_ALIVE_QUERY, topK: 1 });
	});

	it("throws when the index rejects the query (e.g. hibernated)", async () => {
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(JSON.stringify({ error: "index is hibernated" }), {
				status: 400
			})
		);

		await expect(pingVectorIndex(env)).rejects.toThrow();
	});
});
