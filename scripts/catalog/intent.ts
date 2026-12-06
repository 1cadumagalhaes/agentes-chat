/**
 * What a pull request's author says they meant to change: a line `Pictures: <patterns>` in its description, patterns
 * over story titles or ids separated by commas, or `none`. No such line lists nothing (`null`).
 */
export function parseIntent(body: string | null | undefined): string[] | null {
  // A template's example in an HTML comment is no author's word. An unclosed comment runs to the end, as GitHub shows it.
  const text = (body ?? "")
    .split("<!--")
    .map((part, i) => {
      if (i === 0) return part;
      const end = part.indexOf("-->");
      return end < 0 ? "" : part.slice(end + 3);
    })
    .join("");
  const line = /^[ \t]*Pictures:[ \t]*(.*)$/im.exec(text);
  if (!line) return null;
  const value = (line[1] ?? "").trim();
  if (/^none$/i.test(value)) return [];
  return value
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
}

/**
 * A pattern names a story by its id, its title (all of that file's stories), or its title and name. A `*` stands for
 * any run of characters, slashes included: `Kit/*` is everything in the kit.
 */
export const matches = (patterns: string[], story: { id: string; title: string; name: string }) =>
  patterns.some((p) => {
    const pattern = new RegExp(`^${p.split(/\*+/).map(RegExp.escape).join(".*")}$`);
    return [story.id, story.title, `${story.title}/${story.name}`].some((s) => pattern.test(s));
  });
