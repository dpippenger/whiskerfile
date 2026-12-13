CREATE TABLE `medication_doses` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`date` text NOT NULL,
	`notes` text,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `medication_doses_medication_date` ON `medication_doses` (`medication_id`,`date`);--> statement-breakpoint
ALTER TABLE `medications` ADD `repeat_every` integer;--> statement-breakpoint
ALTER TABLE `medications` ADD `repeat_unit` text;