CREATE TABLE `medication_interactions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`pet_id` integer NOT NULL,
	`medication_a_id` integer NOT NULL,
	`medication_b_id` integer NOT NULL,
	`hours_apart` integer,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`pet_id`,`medication_a_id`) REFERENCES `medications`(`pet_id`,`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`pet_id`,`medication_b_id`) REFERENCES `medications`(`pet_id`,`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "medication_interactions_order" CHECK("medication_interactions"."medication_a_id" < "medication_interactions"."medication_b_id"),
	CONSTRAINT "medication_interactions_hours" CHECK("medication_interactions"."hours_apart" is null or "medication_interactions"."hours_apart" between 1 and 720)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `medication_interactions_pair` ON `medication_interactions` (`medication_a_id`,`medication_b_id`);--> statement-breakpoint
CREATE INDEX `medication_interactions_b` ON `medication_interactions` (`medication_b_id`);--> statement-breakpoint
ALTER TABLE `medication_doses` ADD `time` text;--> statement-breakpoint
CREATE UNIQUE INDEX `medications_pet_id` ON `medications` (`pet_id`,`id`);