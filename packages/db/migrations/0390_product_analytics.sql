-- Product analytics in the web and desktop apps (ANALYTICS_PROVIDER): on for every account until the person turns it
-- off, in the onboarding or under Settings › Your account. Without a provider nothing is sent, whatever this says.
ALTER TABLE "users" ADD COLUMN "product_analytics" boolean DEFAULT true NOT NULL;
