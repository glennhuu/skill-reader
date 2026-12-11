PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`repo` text NOT NULL,
	`skill_path` text NOT NULL,
	`tree_sha` text NOT NULL,
	`canonical_commit_sha` text NOT NULL,
	`skill_name` text NOT NULL,
	`purpose_summary` text,
	`lang` text DEFAULT 'en' NOT NULL,
	`pipeline_version` text NOT NULL,
	`llm_provider` text NOT NULL,
	`llm_model` text NOT NULL,
	`status` text NOT NULL,
	`degraded` integer DEFAULT false NOT NULL,
	`featured` integer DEFAULT false NOT NULL,
	`result` text,
	`error` text,
	`usage` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	CONSTRAINT "ck_analyses_status" CHECK("__new_analyses"."status" in ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
INSERT INTO `__new_analyses`("id", "owner", "repo", "skill_path", "tree_sha", "canonical_commit_sha", "skill_name", "purpose_summary", "lang", "pipeline_version", "llm_provider", "llm_model", "status", "degraded", "featured", "result", "error", "usage", "created_at", "updated_at") SELECT "id", "owner", "repo", "skill_path", "tree_sha", "canonical_commit_sha", "skill_name", "purpose_summary", "lang", "pipeline_version", "llm_provider", "llm_model", "status", "degraded", "featured", "result", "error", "usage", "created_at", "updated_at" FROM `analyses`;--> statement-breakpoint
DROP TABLE `analyses`;--> statement-breakpoint
ALTER TABLE `__new_analyses` RENAME TO `analyses`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `idx_sitemap_recent` ON `analyses` (`status`,`degraded`,"updated_at" desc);--> statement-breakpoint
CREATE INDEX `idx_repo_skills` ON `analyses` (`owner`,`repo`,`skill_path`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_featured` ON `analyses` (`featured`,`status`,`degraded`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_analyses_tree` ON `analyses` (`owner`,`repo`,`skill_path`,`tree_sha`);