import type { StoryObj } from "@storybook/react-vite";
import { rememberPublicUrl } from "@/lib/public-origin";
import { type FakeState, meWithRole } from "../../test/fake-api";
import { screen } from "../app";

type Options = NonNullable<Parameters<typeof screen>[1]>;

/** The seeded workspace's visible Portuguese words in English, its people's addresses at example.com. */
export function english(s: FakeState): FakeState {
  const mail = (email: string) => email.replace(/@acme\.com\.br$/, "@example.com");
  for (const m of s.members) m.email = mail(m.email);
  if (s.me) s.me.user = { ...s.me.user, email: mail(s.me.user.email) };
  for (const c of s.credentials) if (c.label === "Claude da Acme") c.label = "Acme's Claude";
  return s;
}

/** Me as a member whose one role adds no permission past what everyone has. */
export function asMember(s: FakeState): FakeState {
  meWithRole(s, []);
  for (const r of s.roles ?? []) if (r.name === "Criadores") r.name = "Makers";
  return s;
}

/**
 * `screen` with the seeded words in English. What a story told the page about the server's public address is forgotten
 * after it.
 */
export function settingsScreen(path: string, options: Options = {}): StoryObj {
  const { state } = options;
  const story = screen(path, {
    ...options,
    state: (s) => english(typeof state === "function" ? (state(s) ?? s) : Object.assign(s, state)),
  });
  return {
    ...story,
    beforeEach: () => () => {
      rememberPublicUrl(null);
    },
  };
}
