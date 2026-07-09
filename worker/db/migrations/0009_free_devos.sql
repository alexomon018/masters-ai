PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_user_memory` (
	`user_id` text NOT NULL,
	`memory_id` text NOT NULL,
	`type` text NOT NULL,
	`memory_key` text,
	`content` text NOT NULL,
	`content_hash` text NOT NULL,
	`source` text DEFAULT 'inferred' NOT NULL,
	`confidence` integer DEFAULT 100 NOT NULL,
	`status` text DEFAULT 'active' NOT NULL,
	`superseded_by` text,
	`source_thread_id` text,
	`created_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	`updated_at` integer DEFAULT (unixepoch() * 1000) NOT NULL,
	PRIMARY KEY(`user_id`, `memory_id`),
	CONSTRAINT "user_memory_type" CHECK("__new_user_memory"."type" IN ('preference', 'fact', 'episode')),
	CONSTRAINT "user_memory_status" CHECK("__new_user_memory"."status" IN ('active', 'provisional', 'revoked', 'superseded')),
	CONSTRAINT "user_memory_source" CHECK("__new_user_memory"."source" IN ('user_stated', 'inferred', 'admin_set')),
	CONSTRAINT "user_memory_confidence" CHECK("__new_user_memory"."confidence" BETWEEN 0 AND 100)
);
--> statement-breakpoint
INSERT INTO `__new_user_memory`("user_id", "memory_id", "type", "memory_key", "content", "content_hash", "source", "confidence", "status", "superseded_by", "source_thread_id", "created_at", "updated_at") SELECT "user_id", "memory_id", "type", "memory_key", "content", "content_hash", "source", "confidence", "status", "superseded_by", "source_thread_id", "created_at", "updated_at" FROM `user_memory`;--> statement-breakpoint
DROP TABLE `user_memory`;--> statement-breakpoint
ALTER TABLE `__new_user_memory` RENAME TO `user_memory`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `user_memory_scope` ON `user_memory` (`user_id`,`type`,`status`);--> statement-breakpoint
CREATE UNIQUE INDEX `user_memory_live_dedup` ON `user_memory` (`user_id`,`content_hash`) WHERE "user_memory"."status" IN ('active', 'provisional');--> statement-breakpoint
CREATE UNIQUE INDEX `user_memory_live_key` ON `user_memory` (`user_id`,`memory_key`) WHERE "user_memory"."memory_key" IS NOT NULL AND "user_memory"."status" IN ('active', 'provisional');