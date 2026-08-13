CREATE TABLE "actuals" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" text NOT NULL,
	"category_id" uuid NOT NULL,
	"month" date NOT NULL,
	"amount_cents" bigint NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "actuals_month_first_day_check" CHECK (extract(day from "actuals"."month") = 1),
	CONSTRAINT "actuals_amount_cents_range_check" CHECK ("actuals"."amount_cents" between 0 and 9007199254740991),
	CONSTRAINT "actuals_note_length_check" CHECK ("actuals"."note" is null or char_length("actuals"."note") <= 1000)
);
--> statement-breakpoint
CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" text NOT NULL,
	"name" varchar(120) NOT NULL,
	"normalized_name" varchar(120) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_owner_normalized_name_unique" UNIQUE("auth_user_id","normalized_name"),
	CONSTRAINT "categories_owner_id_unique" UNIQUE("auth_user_id","id"),
	CONSTRAINT "categories_name_not_blank_check" CHECK (btrim("categories"."name") <> ''),
	CONSTRAINT "categories_normalized_name_not_blank_check" CHECK (btrim("categories"."normalized_name") <> '')
);
--> statement-breakpoint
CREATE TABLE "month_locks" (
	"auth_user_id" text NOT NULL,
	"month" date NOT NULL,
	"locked_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "month_locks_owner_month_pk" PRIMARY KEY("auth_user_id","month"),
	CONSTRAINT "month_locks_month_first_day_check" CHECK (extract(day from "month_locks"."month") = 1)
);
--> statement-breakpoint
CREATE TABLE "plans" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"auth_user_id" text NOT NULL,
	"category_id" uuid NOT NULL,
	"month" date NOT NULL,
	"target_cents" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "plans_owner_category_month_unique" UNIQUE("auth_user_id","category_id","month"),
	CONSTRAINT "plans_month_first_day_check" CHECK (extract(day from "plans"."month") = 1),
	CONSTRAINT "plans_target_cents_range_check" CHECK ("plans"."target_cents" between 0 and 9007199254740991)
);
--> statement-breakpoint
ALTER TABLE "actuals" ADD CONSTRAINT "actuals_owner_category_fk" FOREIGN KEY ("auth_user_id","category_id") REFERENCES "public"."categories"("auth_user_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "plans" ADD CONSTRAINT "plans_owner_category_fk" FOREIGN KEY ("auth_user_id","category_id") REFERENCES "public"."categories"("auth_user_id","id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "actuals_owner_month_category_idx" ON "actuals" USING btree ("auth_user_id","month","category_id");--> statement-breakpoint
CREATE INDEX "actuals_owner_category_idx" ON "actuals" USING btree ("auth_user_id","category_id");--> statement-breakpoint
CREATE INDEX "plans_owner_month_category_idx" ON "plans" USING btree ("auth_user_id","month","category_id");