CREATE TABLE "extension_connections" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"extension_id" uuid NOT NULL,
	"connection" text NOT NULL,
	"host" text,
	"settings" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"client_id" text,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extension_identities" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"package_key" text NOT NULL,
	"subject" text NOT NULL,
	"key_version" integer DEFAULT 1 NOT NULL,
	"previous_until" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "extension_subjects" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"package_key" text NOT NULL,
	"user_id" text NOT NULL,
	"subject" text NOT NULL,
	"linked_at" timestamp with time zone,
	"account" text,
	"status" text DEFAULT 'connected' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "vault_bindings" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"item_id" uuid NOT NULL,
	"extension_id" uuid NOT NULL,
	"connection" text NOT NULL,
	"role" text DEFAULT 'credential' NOT NULL,
	"owner_user_id" text,
	"host" text NOT NULL,
	"send_tag" text NOT NULL,
	"created_for" boolean DEFAULT false NOT NULL,
	"status" text DEFAULT 'connected' NOT NULL,
	"last_error" text,
	"last_error_at" timestamp with time zone,
	"account" text,
	"pending_account" text,
	"fingerprint" text,
	"checked_at" timestamp with time zone,
	"expires_at" timestamp with time zone,
	"expiry_noticed_at" timestamp with time zone,
	"refresh_until" timestamp with time zone,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "extension_id" uuid;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "extension_connection" text;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "extension_owner" text;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "go_hash" text;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "code_sealed" jsonb;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD COLUMN "handback_hash" text;--> statement-breakpoint
ALTER TABLE "secret_requests" ADD COLUMN "extension_id" uuid;--> statement-breakpoint
ALTER TABLE "secret_requests" ADD COLUMN "extension_connection" text;--> statement-breakpoint
ALTER TABLE "vault_items" ADD COLUMN "bound_only" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "vault_uses" ADD COLUMN "extension_id" uuid;--> statement-breakpoint
ALTER TABLE "vault_uses" ADD COLUMN "detail" text;--> statement-breakpoint
ALTER TABLE "extension_connections" ADD CONSTRAINT "extension_connections_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_connections" ADD CONSTRAINT "extension_connections_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_connections" ADD CONSTRAINT "extension_connections_updated_by_user_id_users_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_identities" ADD CONSTRAINT "extension_identities_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_subjects" ADD CONSTRAINT "extension_subjects_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "extension_subjects" ADD CONSTRAINT "extension_subjects_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_bindings" ADD CONSTRAINT "vault_bindings_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_bindings" ADD CONSTRAINT "vault_bindings_item_id_vault_items_id_fk" FOREIGN KEY ("item_id") REFERENCES "public"."vault_items"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_bindings" ADD CONSTRAINT "vault_bindings_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_bindings" ADD CONSTRAINT "vault_bindings_owner_user_id_users_id_fk" FOREIGN KEY ("owner_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_bindings" ADD CONSTRAINT "vault_bindings_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "extension_connections_idx" ON "extension_connections" USING btree ("extension_id","connection");--> statement-breakpoint
CREATE INDEX "extension_connections_org_id_index" ON "extension_connections" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_identities_idx" ON "extension_identities" USING btree ("org_id","package_key");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_identities_subject_index" ON "extension_identities" USING btree ("subject");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_subjects_idx" ON "extension_subjects" USING btree ("org_id","package_key","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "extension_subjects_subject_index" ON "extension_subjects" USING btree ("subject");--> statement-breakpoint
CREATE UNIQUE INDEX "vault_bindings_item_idx" ON "vault_bindings" USING btree ("item_id");--> statement-breakpoint
CREATE UNIQUE INDEX "vault_bindings_team_idx" ON "vault_bindings" USING btree ("extension_id","connection","role") WHERE "vault_bindings"."owner_user_id" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "vault_bindings_person_idx" ON "vault_bindings" USING btree ("extension_id","connection","role","owner_user_id") WHERE "vault_bindings"."owner_user_id" is not null;--> statement-breakpoint
CREATE INDEX "vault_bindings_org_id_index" ON "vault_bindings" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "vault_bindings_expiry_idx" ON "vault_bindings" USING btree ("expires_at") WHERE "vault_bindings"."expires_at" is not null;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "secret_requests" ADD CONSTRAINT "secret_requests_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "vault_uses" ADD CONSTRAINT "vault_uses_extension_id_extensions_id_fk" FOREIGN KEY ("extension_id") REFERENCES "public"."extensions"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "oauth_states" ADD CONSTRAINT "oauth_states_goHash_unique" UNIQUE("go_hash");