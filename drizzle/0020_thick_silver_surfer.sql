CREATE TABLE `ai_settings` (
	`id` integer PRIMARY KEY NOT NULL,
	`provider` text NOT NULL,
	`models` text NOT NULL,
	`prompt` text,
	CONSTRAINT "ai_settings_one_row" CHECK("ai_settings"."id" = 1)
);
