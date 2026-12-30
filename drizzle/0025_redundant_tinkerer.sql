ALTER TABLE `medications` ADD `as_needed` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `medications` ADD `supply_warn_doses` integer;