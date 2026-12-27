ALTER TABLE `medications` ADD `doses_on_timeline` integer DEFAULT false NOT NULL;
--> statement-breakpoint
-- Treatments given on an interval (flea, worming) start with their doses on the timeline; daily ones do not.
UPDATE `medications` SET `doses_on_timeline` = true WHERE `repeat_every` IS NOT NULL;
