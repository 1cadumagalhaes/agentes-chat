CREATE TABLE "extension_agent_runs" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"extension_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"agent_id" uuid NOT NULL,
	"run_id" uuid NOT NULL,
	"room_id" uuid NOT NULL,
	"request" text NOT NULL,
	"returns" jsonb NOT NULL,
	"record" jsonb,
	"status" text DEFAULT 'running' NOT NULL,
	"code" text,
	"answer" jsonb,
	"why" text,
	"failed_text" text,
	"bad_answers" smallint DEFAULT 0 NOT NULL,
	"continued_channel_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"ended_at" timestamp with time zone
);
--> statement-breakpoint
ALTER TABLE "extension_agent_runs" ADD CONSTRAINT "extension_agent_runs_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_agent_runs" ADD CONSTRAINT "extension_agent_runs_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_agent_runs" ADD CONSTRAINT "extension_agent_runs_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_agent_runs" ADD CONSTRAINT "extension_agent_runs_agent_id_agents_id_fk" FOREIGN KEY ("agent_id") REFERENCES "public"."agents"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "extension_agent_runs_user_idx" ON "extension_agent_runs" USING btree ("org_id","user_id","created_at");--> statement-breakpoint
CREATE INDEX "extension_agent_runs_open_idx" ON "extension_agent_runs" USING btree ("org_id","extension_id","user_id") WHERE "extension_agent_runs"."status" = 'running';--> statement-breakpoint
CREATE UNIQUE INDEX "extension_agent_runs_run_idx" ON "extension_agent_runs" USING btree ("run_id");