CREATE TABLE `medication_supplies` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`medication_id` integer NOT NULL,
	`kind` text NOT NULL,
	`date` text NOT NULL,
	`quantity` real NOT NULL,
	`created_by` integer NOT NULL,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`medication_id`) REFERENCES `medications`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `medication_supplies_medication_date` ON `medication_supplies` (`medication_id`,`date`);--> statement-breakpoint
ALTER TABLE `medications` ADD `amount_per_dose` real;--> statement-breakpoint
ALTER TABLE `medications` ADD `refills_remaining` integer;--> statement-breakpoint
ALTER TABLE `medications` ADD `supply_warn_days` integer;