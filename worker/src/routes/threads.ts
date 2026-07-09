import { getAgentByName } from "agents";
import { createClerkClient } from "@clerk/backend";
import { z } from "zod";
import { verifyAnonId } from "../anonId";
import { getDb } from "../db";
import { makeFeedbackRepo } from "../repository/feedback";
import { makeMemoryRepo } from "../repository/memory";
import { makeThreadRepo } from "../repository/threads";
import { makeUserApiKeyRepo } from "../repository/userApiKeys";
import { redisPipeline } from "../redis";
import { tryCatch } from "../../../utils/tryCatch";
import type { NewThread } from "../../db/schema";
import type { Env } from "../env";

interface AuthedRequest {
	userId: string;
}

const THREAD_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;
export const upsertBodySchema = z.object({
	threadId: z.string().regex(THREAD_ID_RE),
	title: z.string().max(120).nullable().optional(),
	pinned: z.boolean().optional(),
	lastMessageAt: z.number().int().nonnegative().optional()
});
export type UpsertBody = z.infer<typeof upsertBodySchema>;

const JSON_HEADERS = { "content-type": "application/json" } as const;

function json(body: unknown, status = 200): Response {
	return new Response(JSON.stringify(body), { status, headers: JSON_HEADERS });
}

export async function listThreads(
	env: Env,
	auth: AuthedRequest
): Promise<Response> {
	const repo = makeThreadRepo(getDb(env));
	const rows = await repo.listForUser(auth.userId);
	return json(
		rows.map((r) => ({
			id: r.threadId,
			title: r.title ?? "New Chat",
			pinned: r.pinned,
			createdAt: r.createdAt,
			updatedAt: r.updatedAt,
			lastMessageAt: r.lastMessageAt
		}))
	);
}

export async function upsertThread(
	env: Env,
	auth: AuthedRequest,
	body: UpsertBody
): Promise<Response> {
	const repo = makeThreadRepo(getDb(env));
	const owners = await repo.listOwnerIds(body.threadId);
	if (owners.some((o) => o !== auth.userId)) {
		return json({ error: "Thread access denied" }, 403);
	}
	const now = new Date();
	const existing = await repo.get(auth.userId, body.threadId);
	// Only the first-send registration carries lastMessageAt; metadata-only
	// updates (auto-name title, pin toggle) must not re-create a row, or a
	// late rename racing DELETE /threads/:id resurrects the deleted thread.
	if (!existing && body.lastMessageAt === undefined) {
		return json({ error: "Thread not found" }, 404);
	}
	const row: NewThread = {
		userId: auth.userId,
		threadId: body.threadId,
		title: body.title ?? existing?.title ?? "New Chat",
		pinned: body.pinned ?? existing?.pinned ?? false,
		createdAt: existing?.createdAt ?? now,
		updatedAt: now,
		lastMessageAt:
			body.lastMessageAt !== undefined ? new Date(body.lastMessageAt) : now
	};
	await repo.upsert(row);
	return json({ ok: true });
}

export async function deleteThread(
	env: Env,
	auth: AuthedRequest,
	threadId: string
): Promise<Response> {
	const repo = makeThreadRepo(getDb(env));
	await makeFeedbackRepo(getDb(env)).deleteAllForThread(auth.userId, threadId);
	await repo.delete(auth.userId, threadId);
	try {
		const agent = await getAgentByName(env.MastersChatAgent, threadId);
		await agent.clearHistory();
	} catch {
		// DO may never have been instantiated.
	}
	return new Response(null, { status: 204 });
}

export async function claimAnonThreads(
	env: Env,
	auth: AuthedRequest,
	anonIdSigned: string
): Promise<Response> {
	if (!auth.userId.startsWith("user:")) {
		return json({ error: "authenticated user required" }, 403);
	}
	if (!env.ANON_ID_SECRET) {
		return json({ error: "server misconfigured" }, 500);
	}

	const rawId = await verifyAnonId(anonIdSigned, env.ANON_ID_SECRET);
	if (!rawId) {
		return json({ error: "invalid anonId" }, 400);
	}

	const fromUserId = `anon:${rawId}`;
	if (fromUserId === auth.userId) {
		return json({ ok: true, reassigned: 0 });
	}

	const repo = makeThreadRepo(getDb(env));
	const reassigned = await repo.reassignUser(fromUserId, auth.userId);
	return json({ ok: true, reassigned });
}

export async function deleteAllForUser(
	env: Env,
	auth: AuthedRequest
): Promise<Response> {
	const repo = makeThreadRepo(getDb(env));

	// A D1 failure anywhere in the cascade must come back as a normalized 5xx —
	// an unhandled throw would escape route dispatch and return a CORS-less 500.
	const cascade = await tryCatch(
		(async () => {
			const rows = await repo.listForUser(auth.userId);

			await Promise.allSettled(
				rows.map(async (r) => {
					try {
						const agent = await getAgentByName(
							env.MastersChatAgent,
							r.threadId
						);
						await agent.clearHistory();
					} catch {
						// ignored
					}
				})
			);

			await makeFeedbackRepo(getDb(env)).deleteAllForUser(auth.userId);
			await makeUserApiKeyRepo(getDb(env)).deleteAllForUser(auth.userId);
			// Long-term memory is the most sensitive derived artifact we hold about a
			// user (the article's GDPR concern), so the account-delete cascade must wipe
			// it alongside threads, feedback, and keys.
			await makeMemoryRepo(getDb(env)).deleteAllForUser(auth.userId);

			return repo.deleteAllForUser(auth.userId);
		})()
	);
	if (!cascade.success) {
		// eslint-disable-next-line no-console
		console.error("Error deleting user data:", cascade.error);
		return json({ error: "Error deleting user" }, 500);
	}
	const removed = cascade.data;

	// For authed users, finish the cascade the old Next /api/delete-user route
	// performed after hitting the worker: wipe per-user Redis quota counters,
	// then delete the Clerk identity last (irreversible). Anon callers have
	// neither, so the data cascade above is the whole job.
	if (auth.userId.startsWith("user:")) {
		const clerkId = auth.userId.slice("user:".length);

		try {
			await redisPipeline(env, [
				["DEL", `message_count:${auth.userId}`],
				["DEL", `name_thread_count:${auth.userId}`]
			]);
		} catch {
			// Best-effort — these keys expire after 24h anyway.
		}

		try {
			const clerk = createClerkClient({ secretKey: env.CLERK_SECRET_KEY });
			await clerk.users.deleteUser(clerkId);
		} catch (error) {
			// eslint-disable-next-line no-console
			console.error("Error deleting Clerk user:", error);
			return json({ error: "Error deleting user" }, 500);
		}
	}

	return json({ ok: true, removed });
}
