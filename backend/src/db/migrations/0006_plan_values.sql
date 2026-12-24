-- Pro costs 399 rupees a month (in paise), and Free allows 5, 50 and 500 requests.
-- Changes only the values we started with, so nothing an administrator has set is lost.
UPDATE "plans" SET "price" = 39900, "updated_at" = now() WHERE "slug" = 'pro' AND "price" IS NULL;--> statement-breakpoint
UPDATE "plans" SET "requests_per_minute" = 5, "requests_per_week" = 50, "requests_per_month" = 500, "updated_at" = now()
WHERE "slug" = 'free' AND "requests_per_minute" = 10 AND "requests_per_week" = 100 AND "requests_per_month" = 1000;
