import { LIMITS, PACKAGE_EXTENSION } from "@agenteschat/ato";
import {
  ApiError,
  type ExtensionPreview,
  type ExtensionSource,
  type ExtensionSummary,
  type ExtensionTableInfo,
  useInstallExtension,
  usePreviewExtension,
} from "@agenteschat/client";
import { contentText } from "@agenteschat/client/lib/extensions";
import { formatBytes } from "@agenteschat/client/lib/files";
import { lowerFirst } from "@agenteschat/client/lib/format";
import {
  Alert,
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  Disclosure,
  Field,
  Icon,
  type IconName,
  Input,
  Locked,
  TabPanel,
  Tabs,
} from "@agenteschat/ui";
import { type DragEvent, type ReactNode, useRef, useState } from "react";
import { Trans, useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { fileToBase64 } from "@/components/ProfilePhoto";
import { TYPED_VALUES } from "@/i18n";
import { hasFiles } from "@/lib/obsidian";
import { atoIcon } from "./ato-icons";
import { callLabels, changeText, connectionLines, OPS, reachedHost, splitOp, type TableOp } from "./capabilities";
import { extensionErrorText } from "./words";

/**
 * Installing an extension (ADR 0275 §3), in two steps: where the package comes from (a `.agentes` file or a public https
 * address the server downloads), then what it is and what it may do, before anything is stored. An update shows only
 * what it may do that the installed version couldn't, with the whole of it a click away; installing sends the
 * preview's checksum and the changes the person saw, so a file that changed since, or a consent that's out of date, is
 * refused.
 */

type Way = "file" | "url";
type Review = { source: ExtensionSource; preview: ExtensionPreview };

const MB = 1024 * 1024;
const MAX_MB = Math.round(LIMITS.packageBytes / MB);
/** What the server downloads: https only, no spaces (it checks again, with its own rules on where it may go). */
const isPackageUrl = (v: string) => /^https:\/\/[^\s]+$/i.test(v);

export function InstallExtensionDialog({
  current,
  onClose,
  onInstalled,
}: {
  /** The install being updated; null: a new one (a package of one already installed updates it all the same). */
  current: ExtensionSummary | null;
  onClose: () => void;
  /** Installed or updated; `changes`: what the person agreed to that the installed version couldn't do. */
  onInstalled: (ext: ExtensionSummary, updated: boolean, changes: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const preview = usePreviewExtension(org.id);
  const install = useInstallExtension(org.id);
  const [way, setWay] = useState<Way>(current?.source === "url" ? "url" : "file");
  const [file, setFile] = useState<File | null>(null);
  const [url, setUrl] = useState(current?.sourceUrl ?? "");
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [review, setReview] = useState<Review | null>(null);
  const [reading, setReading] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const busy = reading || preview.isPending || install.isPending;

  const pick = (next: File | null) => {
    setFile(next);
    setError(null);
  };
  const read = async () => {
    if (busy) return;
    setError(null);
    let source: ExtensionSource;
    if (way === "file") {
      if (!file) return setError(t("extensions.install.fileMissing"));
      if (file.size > LIMITS.packageBytes) return setError(t("extensions.errors.tooLarge", { max: MAX_MB }));
      setReading(true);
      try {
        source = { file: await fileToBase64(file) };
      } catch {
        return setError(t("extensions.install.fileUnreadable"));
      } finally {
        setReading(false);
      }
    } else {
      const clean = url.trim();
      if (!isPackageUrl(clean)) return setError(t("extensions.install.urlInvalid"));
      source = { url: clean };
    }
    preview.mutate(
      { source, locale: i18n.language },
      {
        onSuccess: (p) => setReview({ source, preview: p }),
        onError: (err) => setError(extensionErrorText(t, err, i18n.language)),
      },
    );
  };
  // Another extension's package, from this one's Update: refused here, before the person reads it as this one's.
  const elsewhere = Boolean(current && review && review.preview.current?.id !== current.id);
  const confirm = () => {
    if (!review || review.preview.blocked || elsewhere || busy) return;
    setError(null);
    install.mutate(
      {
        source: review.source,
        sha256: review.preview.sha256,
        accept: review.preview.changes,
        locale: i18n.language,
      },
      {
        onSuccess: (ext) => onInstalled(ext, review.preview.current !== null, review.preview.changes),
        onError: (err) => setError(extensionErrorText(t, err, i18n.language)),
      },
    );
  };
  // A file dropped on the panel is always caught (the browser would open it in place of the app); while a read runs
  // it is refused.
  const dragOver = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = busy ? "none" : "copy";
    if (!busy) setOver(true);
  };
  const drop = (e: DragEvent) => {
    if (!hasFiles(e.dataTransfer)) return;
    e.preventDefault();
    setOver(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped && !busy) pick(dropped);
  };

  if (review) {
    const p = review.preview;
    const updating = p.current !== null;
    // A package that can't go in (another extension's, or one the installed version refuses): the reason and Close,
    // with nothing to agree to. The same file again isn't a mistake, so it reads as a fact, not an error.
    const refused = elsewhere || Boolean(p.blocked);
    const same = p.blocked?.code === "extension.already_installed";
    // A question only when there is one to answer: a refusal says what it is, the same version says so in its title.
    const title = same
      ? t("extensions.review.sameTitle", { name: p.name })
      : refused
        ? t(updating || elsewhere ? "extensions.review.cantUpdateTitle" : "extensions.review.cantInstallTitle", {
            name: elsewhere && current ? current.name : p.name,
          })
        : t(updating ? "extensions.review.updateTitle" : "extensions.review.installTitle", { name: p.name });
    return (
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={title}
        closeLabel={t("common.close")}
        width={560}
        unsaved={busy}
        leading={
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            icon="chevronLeft"
            aria-label={t("common.back")}
            disabled={busy}
            onClick={() => {
              setReview(null);
              setError(null);
            }}
          />
        }
      >
        <Locked when={busy}>
          <DialogBody className="ext-review">
            <ReviewHead preview={p} refused={refused} />
            {elsewhere && current ? (
              <Alert>{t("extensions.review.notThisOne", { name: current.name })}</Alert>
            ) : p.blocked && !same ? (
              <Alert>
                {extensionErrorText(t, new ApiError(409, p.blocked.code, p.blocked.message), i18n.language)}
              </Alert>
            ) : null}
            {!refused && (updating ? <Changes preview={p} /> : <Everything preview={p} />)}
            {!refused && p.readme && (
              <Disclosure summary={t("extensions.review.readme")} className="ext-review__more">
                {/* The package's own words, as text: nothing in them is markup or a link. */}
                <div className="ext-review__readme">{p.readme}</div>
              </Disclosure>
            )}
            {error && <Alert>{error}</Alert>}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button onClick={onClose} disabled={install.isPending}>
            {refused ? t("common.close") : t("common.cancel")}
          </Button>
          {!refused && (
            <Button variant="primary" loading={install.isPending} disabled={busy} onClick={confirm}>
              {updating ? t("extensions.review.update", { version: p.version }) : t("extensions.review.install")}
            </Button>
          )}
        </DialogFooter>
      </Dialog>
    );
  }

  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={current ? t("extensions.install.updateTitle", { name: current.name }) : t("extensions.install.title")}
      closeLabel={t("common.close")}
      width={560}
      unsaved={busy}
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          void read();
        }}
      >
        <Locked when={busy}>
          <DialogBody>
            <Tabs
              value={way}
              onValueChange={(v) => {
                setWay(v);
                setError(null);
              }}
              label={t("extensions.install.how")}
              items={[
                { value: "file", label: t("extensions.install.tab.file") },
                { value: "url", label: t("extensions.install.tab.url") },
              ]}
            >
              <TabPanel value="file">
                {/* biome-ignore lint/a11y/noStaticElementInteractions: a bigger drop target; the file button is the keyboard way */}
                <div
                  className="ext-drop"
                  data-over={over || undefined}
                  onDragOver={dragOver}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
                  }}
                  onDrop={drop}
                >
                  <Icon name="puzzle" size={20} className="ext-drop__icon" />
                  <p className="ext-drop__text">{t("extensions.install.fileHelp", { max: MAX_MB })}</p>
                  {/* Our button over a hidden file input: never the native control look. */}
                  <input
                    ref={fileInput}
                    type="file"
                    accept={PACKAGE_EXTENSION}
                    className="ac-visually-hidden"
                    aria-label={t("extensions.install.filePick")}
                    onChange={(e) => {
                      pick(e.target.files?.[0] ?? null);
                      e.target.value = "";
                    }}
                  />
                  <Button type="button" icon="attach" onClick={() => fileInput.current?.click()}>
                    {t("extensions.install.filePick")}
                  </Button>
                  <p className="small muted" aria-live="polite">
                    {file
                      ? `${file.name} · ${formatBytes(i18n.language, file.size)}`
                      : t("extensions.install.fileNone")}
                  </p>
                </div>
              </TabPanel>
              <TabPanel value="url">
                <Field
                  label={t("extensions.install.url")}
                  id="extension-url"
                  hint={{
                    name: t("common.about", { label: t("extensions.install.url") }),
                    text: t("extensions.install.urlHelp"),
                  }}
                >
                  <Input
                    value={url}
                    onChange={(e) => {
                      setUrl(e.target.value);
                      setError(null);
                    }}
                    placeholder={t("extensions.install.urlPlaceholder")}
                    inputMode="url"
                    autoComplete="off"
                    spellCheck={false}
                  />
                </Field>
              </TabPanel>
            </Tabs>
            {error && <Alert>{error}</Alert>}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={busy}
            disabled={busy || (way === "file" ? !file : !url.trim())}
          >
            {t("extensions.install.next")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/**
 * Its mark and name, who publishes it and which version (from which, on an update to another), then who signed it:
 * that last only for a package that can go in, where it helps decide.
 */
function ReviewHead({ preview: p, refused }: { preview: ExtensionPreview; refused: boolean }) {
  const { t } = useTranslation();
  const site = p.homepage && isPackageUrl(p.homepage) ? hostOf(p.homepage) : null;
  const facts = [
    p.publisher.name,
    p.current && p.current.version !== p.version
      ? t("extensions.review.versionFrom", { from: p.current.version, to: p.version })
      : t("extensions.review.version", { version: p.version }),
    ...(p.license ? [t("extensions.review.license", { license: p.license })] : []),
  ];
  const sameKey = p.signed && p.current?.signed && p.current.signed.fingerprint === p.signed.fingerprint;
  return (
    <>
      <div className="ext-review__head ac-iconline">
        <Icon name={atoIcon(p.icon)} size={20} className="ext-review__mark" />
        <div className="ext-review__who">
          <p className="ext-review__name">{p.name}</p>
          <p className="small muted">
            {facts.join(" · ")}
            {site && p.homepage && (
              <>
                {" · "}
                <a href={p.homepage} target="_blank" rel="noopener noreferrer" className="ac-link">
                  {site}
                </a>
              </>
            )}
          </p>
        </div>
      </div>
      {p.description && <p className="ext-review__desc">{p.description}</p>}
      {refused ? null : p.signed ? (
        <Part icon="shield" title={t("extensions.review.signed")}>
          {sameKey ? (
            t("extensions.review.sameKey")
          ) : (
            <>
              {t("extensions.review.signedText", { publisher: p.publisher.name })}{" "}
              <code className="ext-review__key">{p.signed.fingerprint}</code>
            </>
          )}
        </Part>
      ) : (
        <Part icon="alert" title={t("extensions.review.unsigned")} warn>
          {t("extensions.review.unsignedText")}
        </Part>
      )}
    </>
  );
}

const hostOf = (href: string) => {
  try {
    return new URL(href).host;
  } catch {
    return null;
  }
};

/** One thing it brings or may do: an icon, what it is, and the details under it. */
function Part({ icon, title, warn, children }: { icon: IconName; title: string; warn?: boolean; children: ReactNode }) {
  return (
    <div className="ext-review__part ac-iconline" data-warn={warn || undefined}>
      <Icon name={icon} size={18} className="ext-review__icon" />
      <div className="ext-review__text">
        <p className="ext-review__title">{title}</p>
        <div className="ext-review__body small">{children}</div>
      </div>
    </div>
  );
}

/**
 * A package's writes by table, the tables in the schema's order (`tables`, as the records line lists them) and each
 * table's operations in a stable order: every list of the review reads in the same order.
 */
function byTable(ops: readonly string[], tables: readonly ExtensionTableInfo[]): Map<string, TableOp["op"][]> {
  const found = new Map<string, TableOp["op"][]>();
  for (const s of ops) {
    const w = splitOp(s);
    if (!w) continue;
    found.set(w.table, [...(found.get(w.table) ?? []), w.op]);
  }
  const rank = (name: string) => {
    const i = tables.findIndex((x) => x.name === name);
    return i >= 0 ? i : tables.length;
  };
  const out = new Map<string, TableOp["op"][]>();
  for (const table of [...found.keys()].sort((a, b) => rank(a) - rank(b))) {
    const list = found.get(table) ?? [];
    out.set(
      table,
      OPS.filter((o) => list.includes(o)),
    );
  }
  return out;
}

/** Everything a package brings and may do, as a first install shows it. */
function Everything({ preview: p }: { preview: ExtensionPreview }) {
  const { t, i18n } = useTranslation();
  const list = (items: string[]) =>
    new Intl.ListFormat(i18n.language, { style: "long", type: "conjunction" }).format(items);
  const label = (name: string) => p.tables.find((x) => x.name === name)?.label ?? name;
  const agentTables = p.tables.filter((x) => x.agents.read || x.agents.write || x.agents.delete);
  const agentCalls = p.connections.filter((c) => c.agents.length > 0);
  // Content comes with the package, read only (ADR 0275 §12): it isn't among what the workspace keeps.
  const content = contentText(t, i18n.language, p.tables);
  const kept = p.tables.filter((x) => x.content === null);
  const writes = byTable(p.capabilities.writes, p.tables);
  const sensitive = byTable(p.capabilities.sensitive, p.tables);
  // "Deals: create, edit and delete", the table's (or service's) name in the ink, each line one table. The package's
  // own words are shown as text: never parsed as the sentence's tags.
  const tableLine = (key: string, table: string, verbs: string[]) => (
    <li key={key}>
      <Trans
        i18nKey="extensions.review.tableOps"
        values={{ table, ops: list(verbs) }}
        components={{ b: <span className="ext-review__what" /> }}
        {...TYPED_VALUES}
      />
    </li>
  );
  const opLines = (ops: Map<string, TableOp["op"][]>) => (
    <ul className="ext-review__lines">
      {[...ops].map(([table, verbs]) =>
        tableLine(
          table,
          label(table),
          verbs.map((op) => t(`extensions.review.op.${op}`)),
        ),
      )}
    </ul>
  );
  return (
    <div className="ext-review__parts">
      <Part icon="sidebar" title={t("extensions.review.pages")}>
        {p.pages.length > 0 ? list(p.pages.map((x) => x.label)) : t("extensions.review.noPages")}
      </Part>
      {content && (
        <Part icon="book" title={t("extensions.review.content")}>
          {content} {t("extensions.review.contentRead")}
        </Part>
      )}
      <Part icon="database" title={t("extensions.review.records")}>
        {kept.length > 0
          ? t("extensions.review.recordsText", { tables: list(kept.map((x) => lowerFirst(x.label, i18n.language))) })
          : t("extensions.review.noRecords")}
      </Part>
      {writes.size > 0 && (
        <Part icon="edit" title={t("extensions.review.screens")}>
          {opLines(writes)}
        </Part>
      )}
      {p.connections.length > 0 && <OutsideServices preview={p} list={list} />}
      <Part icon="agent" title={t("extensions.review.agents")}>
        {agentTables.length > 0 || agentCalls.length > 0 ? (
          <>
            <ul className="ext-review__lines">
              {agentTables.map((x) =>
                tableLine(x.name, x.label, [
                  ...(x.agents.read ? [t("extensions.review.access.read")] : []),
                  ...(x.agents.write ? [t("extensions.review.op.insert"), t("extensions.review.op.update")] : []),
                  ...(x.agents.delete ? [t("extensions.review.op.delete")] : []),
                ]),
              )}
              {/* An outside service's calls offered to agents (ADR 0276 §7.3), in a table's line, each write that asks
                  first said so. */}
              {agentCalls.map((c) => tableLine(`connection:${c.name}`, c.label, callLabels(t, c.agents)))}
            </ul>
            <p className="muted">{t("extensions.review.agentsChosen")}</p>
          </>
        ) : (
          t("extensions.review.noAgents")
        )}
      </Part>
      {(p.capabilities.links ||
        p.capabilities.ask ||
        p.capabilities.agentRuns ||
        p.capabilities.videos ||
        p.capabilities.embeds) && (
        <Part icon="external" title={t("extensions.review.outside")}>
          <ul className="ext-review__lines">
            {p.capabilities.links && <li>{t("extensions.review.links")}</li>}
            {p.capabilities.ask && <li>{t("extensions.review.ask")}</li>}
            {p.capabilities.agentRuns && <li>{t("extensions.review.agentRuns")}</li>}
            {p.capabilities.videos && <li>{t("extensions.review.videos")}</li>}
            {p.capabilities.embeds && <li>{t("extensions.review.embeds")}</li>}
          </ul>
        </Part>
      )}
      {sensitive.size > 0 && (
        <Part icon="approve" title={t("extensions.review.sensitive")}>
          {opLines(sensitive)}
        </Part>
      )}
    </div>
  );
}

/**
 * The outside services it reaches (ADR 0276 §7.3), one block each: its name and where it reaches, then what will be
 * asked for, who learns who is asking, what it reads, changes and sends. What agents may use is in the agents' part.
 */
function OutsideServices({ preview: p, list }: { preview: ExtensionPreview; list: (items: string[]) => string }) {
  const { t } = useTranslation();
  return (
    <Part icon="globe" title={t("extensions.review.connections.title")}>
      {p.connections.map((c) => (
        <ul key={c.name} className="ext-review__lines">
          <li>
            {/* The package's own words, shown as text: never parsed as the sentence's tags. */}
            <Trans
              i18nKey="extensions.review.connections.head"
              values={{ service: c.label, host: reachedHost(t, c) }}
              components={{ b: <span className="ext-review__what" /> }}
              {...TYPED_VALUES}
            />
          </li>
          {connectionLines(t, c, list).map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      ))}
    </Part>
  );
}

/** An update: what it may do that the installed version couldn't, then all of it, folded. */
function Changes({ preview: p }: { preview: ExtensionPreview }) {
  const { t } = useTranslation();
  return (
    <>
      {p.changes.length > 0 ? (
        <Part icon="info" title={t("extensions.review.changes")}>
          <ul className="ext-review__lines">
            {p.changes.map((code) => (
              <li key={code}>{changeText(t, code, p.tables, p.connections)}</li>
            ))}
          </ul>
        </Part>
      ) : (
        <Part icon="check" title={t("extensions.review.noChanges")}>
          {t("extensions.review.noChangesText")}
        </Part>
      )}
      <Disclosure summary={t("extensions.review.all")} className="ext-review__more">
        <Everything preview={p} />
      </Disclosure>
    </>
  );
}
