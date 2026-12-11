import { Index } from "@upstash/vector";
import type { Env } from "./env";

// Upstash hibernates a vector index it considers inactive for eight weeks. A
// daily one-result query from the Cron Trigger keeps the RAG index active even
// when no one is chatting.
export const KEEP_ALIVE_QUERY = "JavaScript closures";

type KeepAliveEnv = Pick<
	Env,
	"UPSTASH_VECTOR_REST_URL" | "UPSTASH_VECTOR_REST_TOKEN"
>;

export async function pingVectorIndex(env: KeepAliveEnv): Promise<number> {
	const vector = new Index({
		url: env.UPSTASH_VECTOR_REST_URL,
		token: env.UPSTASH_VECTOR_REST_TOKEN
	});
	const results = await vector.query({ data: KEEP_ALIVE_QUERY, topK: 1 });
	// eslint-disable-next-line no-console
	console.log(
		`[keepAlive] vector index answered with ${results.length} hit(s)`
	);
	return results.length;
}
