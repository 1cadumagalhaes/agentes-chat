/**
 * What a pull request's author says they meant to change: a line `Pictures: <patterns>` in its description, globs
 * over story titles or ids separated by commas, or `none`. No such line lists nothing (`null`).
 */
export function parseIntent(body: string | null | undefined): string[] | null {
  // A template's example in an HTML comment is no author's word.
  const text = (body ?? "").replace(/<!--[\s\S]*?-->/g, "");
  const line = /^[ \t]*Pictures:[ \t]*(.*)$/im.exec(text);
  if (!line) return null;
  const value = (line[1] ?? "").trim();
  if (/^none$/i.test(value)) return [];
  return value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/** A pattern names a story by its id, its title (all of that file's stories), or its title and name. */
export const matches = (patterns: string[], story: { id: string; title: string; name: string }) =>
  patterns.some((p) => {
    const glob = new Bun.Glob(p);
    return glob.match(story.id) || glob.match(story.title) || glob.match(`${story.title}/${story.name}`);
  });
