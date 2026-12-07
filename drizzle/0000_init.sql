CREATE TABLE `analyses` (
	`id` text PRIMARY KEY NOT NULL,
	`owner` text NOT NULL,
	`repo` text NOT NULL,
	`skill_path` text NOT NULL,
	`tree_sha` text NOT NULL,
	`canonical_commit_sha` text NOT NULL,
	`skill_name` text NOT NULL,
	`purpose_summary` text,
	`lang` text DEFAULT 'zh-CN' NOT NULL,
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
	CONSTRAINT "ck_analyses_status" CHECK("analyses"."status" in ('queued', 'running', 'done', 'failed'))
);
--> statement-breakpoint
CREATE INDEX `idx_sitemap_recent` ON `analyses` (`status`,`degraded`,"updated_at" desc);--> statement-breakpoint
CREATE INDEX `idx_repo_skills` ON `analyses` (`owner`,`repo`,`skill_path`,"created_at" desc);--> statement-breakpoint
CREATE INDEX `idx_featured` ON `analyses` (`featured`,`status`,`degraded`);--> statement-breakpoint
CREATE UNIQUE INDEX `uq_analyses_tree` ON `analyses` (`owner`,`repo`,`skill_path`,`tree_sha`);--> statement-breakpoint
CREATE TABLE `analysis_files` (
	`analysis_id` text NOT NULL,
	`path` text NOT NULL,
	`sha256` text NOT NULL,
	`size` integer NOT NULL,
	`kind` text NOT NULL,
	`content` text,
	`truncated` integer NOT NULL,
	PRIMARY KEY(`analysis_id`, `path`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analyses`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "ck_analysis_files_kind" CHECK("analysis_files"."kind" in ('text', 'binary'))
);
--> statement-breakpoint
CREATE TABLE `commit_aliases` (
	`owner` text NOT NULL,
	`repo` text NOT NULL,
	`commit_sha` text NOT NULL,
	`skill_path` text NOT NULL,
	`tree_sha` text NOT NULL,
	`analysis_id` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`owner`, `repo`, `commit_sha`, `skill_path`),
	FOREIGN KEY (`analysis_id`) REFERENCES `analyses`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `idx_alias_analysis` ON `commit_aliases` (`analysis_id`);