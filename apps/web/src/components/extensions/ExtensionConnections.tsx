import {
  type ExtensionConnection,
  type ExtensionSummary,
  useExtensionConnections,
  useExtensionCredential,
  useVault,
  type VaultAccess,
  type VaultItem,
} from "@agenteschat/client";
import { connectionStatus } from "@agenteschat/client/lib/extensions";
import { formatShortDate } from "@agenteschat/client/lib/format";
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Icon,
  Locked,
  SettingNote,
} from "@agenteschat/ui";
import type { TFunction } from "i18next";
import { useEffect, useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { accessSentence } from "@/components/vault/VaultAccess";
import { VaultItemDialog } from "@/components/vault/VaultItemDialog";
import { VaultBoundKeyDialog } from "@/components/vault/VaultNewDialog";
import { useDirectory } from "@/hooks/useDirectory";
import { copyText } from "@/lib/context-menu";
import { useToast } from "@/lib/toast";
import { extensionErrorText } from "./words";
import "./connections.css";

type Saved = { connection: ExtensionConnection; checked: boolean };

/** What the toast says once a key is kept: who the service says it is, or that it couldn't be tried. */
function savedText(t: TFunction, service: string, saved: Saved): string {
  if (!saved.checked) return t("extensions.connections.savedUnchecked", { service });
  const account = saved.connection.workspace?.account;
  return account
    ? t("extensions.connections.saved", { account })
    : t("extensions.connections.savedNoAccount", { service });
}

/** An address the package gives ("Where to get it"): only https, and never opened without asking. */
const outsideUrl = (url: string | null) => (url && /^https:\/\/[^\s]+$/i.test(url) ? url : null);

/**
 * An extension's outside services (ADR 0276 §3B.9, §7.4), for everyone who sees its settings: each one's state in
 * words, in its tone. Who manages credentials adds the workspace's key (a new one, through the Vault's own form, or
 * one saved there), replaces, confirms, unlinks or removes it, opens it in the Vault, and gives an identity host its
 * key info. Nobody else sees a key's hint, item or who may use it; the server says who manages (`canManage`) and
 * checks it again on every change.
 */
export function ExtensionConnectionsDialog({
  ext,
  adding: start,
  onClose,
}: {
  ext: ExtensionSummary;
  /** A service whose key to add first (the row's "Add key"): its form opens over the list. */
  adding?: string;
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const list = useExtensionConnections(org.id, ext.id, i18n.language);
  const cred = useExtensionCredential(org.id, ext.id);
  const [adding, setAdding] = useState<{ name: string; replacing: boolean } | null>(null);
  // The row's "Add key" opens the form once the list is open under it, never in the same render: a dialog hides
  // everything outside it from screen readers as it opens, so two opened at once would hide the form itself.
  useEffect(() => {
    if (start) setAdding({ name: start, replacing: false });
  }, [start]);
  const [picking, setPicking] = useState<string | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);
  const [rotating, setRotating] = useState(false);
  const [linkOut, setLinkOut] = useState<string | null>(null);
  const [vaultItem, setVaultItem] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const items = list.data ?? [];
  const byName = (name: string | null) => items.find((c) => c.name === name) ?? null;
  const add = byName(adding?.name ?? null);
  const pick = byName(picking);
  const gone = byName(removing);
  const identity = items.find((c) => c.canManage && c.identityKey);
  // Who may use each key, as the Vault says it: only who manages credentials sees a key's item (ADR 0276 §3B.9).
  const seesItems = items.some((c) => c.canManage && Boolean(c.workspace?.itemId));
  const vault = useVault(org.id, seesItems);
  // Taking a key off: one picked from the Vault is unlinked and stays there; one added here is removed.
  const unlinking = Boolean(gone?.workspace?.picked);
  const itemOf = (c: ExtensionConnection) =>
    vault.data?.items.find((i) => c.workspace?.itemId && i.id === c.workspace.itemId) ?? null;
  const failed = (err: unknown) => toast.show(extensionErrorText(t, err, i18n.language), "error");

  const saveKey = async (c: ExtensionConnection, values: Record<string, string>, access: VaultAccess | undefined) => {
    setError(null);
    try {
      const saved = adding?.replacing
        ? await cred.replace.mutateAsync({ name: c.name, parts: values })
        : await cred.bind.mutateAsync({
            name: c.name,
            bind: { create: { parts: values, ...(access ? { access } : {}) } },
          });
      setAdding(null);
      toast.show(savedText(t, c.label, saved), "success");
    } catch (err) {
      // A refusal stays in the form, as its field's error (ADR 0276 §7.4).
      setError(extensionErrorText(t, err, i18n.language));
    }
  };
  const pickKey = async (c: ExtensionConnection, itemId: string, boundOnly: boolean) => {
    setError(null);
    try {
      const saved = await cred.bind.mutateAsync({ name: c.name, bind: { itemId, boundOnly } });
      setPicking(null);
      toast.show(savedText(t, c.label, saved), "success");
    } catch (err) {
      setError(extensionErrorText(t, err, i18n.language));
    }
  };

  return (
    <>
      <Dialog
        open
        onOpenChange={(o) => !o && onClose()}
        title={t("extensions.connections.dialogTitle", { name: ext.name })}
        closeLabel={t("common.close")}
        width={560}
      >
        <DialogBody>
          {list.isLoading ? (
            <LoadingList count={1} />
          ) : list.isError && !list.data ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : items.length === 0 ? (
            <EmptyState size="panel" title={t("extensions.connections.none")} />
          ) : (
            <ul className="ext-conn__list" aria-label={t("extensions.connections.dialogTitle", { name: ext.name })}>
              {items.map((c) => (
                <ConnectionRow
                  key={c.name}
                  c={c}
                  item={itemOf(c)}
                  busy={
                    (cred.confirm.isPending && cred.confirm.variables?.name === c.name) ||
                    (cred.remove.isPending && cred.remove.variables === c.name)
                  }
                  onAdd={(replacing) => {
                    setError(null);
                    setAdding({ name: c.name, replacing });
                  }}
                  onPick={() => {
                    setError(null);
                    setPicking(c.name);
                  }}
                  onRemove={() => setRemoving(c.name)}
                  onVault={(id) => setVaultItem(id)}
                  onConfirm={(account) =>
                    cred.confirm.mutate(
                      { name: c.name, account },
                      {
                        onSuccess: () => toast.show(t("extensions.connections.confirmed", { account }), "success"),
                        onError: failed,
                      },
                    )
                  }
                />
              ))}
            </ul>
          )}
          {identity?.identityKey && (
            <IdentityBlock
              host={identity.host ?? identity.label}
              info={identity.identityKey}
              onRotate={() => setRotating(true)}
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{t("common.close")}</Button>
        </DialogFooter>
      </Dialog>
      {add && adding && (
        <VaultBoundKeyDialog
          service={add.label}
          host={add.host}
          parts={add.parts}
          help={add.help}
          replacing={adding.replacing}
          busy={cred.bind.isPending || cred.replace.isPending}
          error={error}
          onWhere={outsideUrl(add.url) ? () => setLinkOut(add.url) : undefined}
          onSave={(values, access) => saveKey(add, values, access)}
          onClose={() => setAdding(null)}
        />
      )}
      {pick && (
        <PickKeyDialog
          c={pick}
          busy={cred.bind.isPending}
          error={error}
          onPick={(itemId, boundOnly) => void pickKey(pick, itemId, boundOnly)}
          onClose={() => setPicking(null)}
        />
      )}
      {gone?.workspace && (
        <Dialog
          open
          onOpenChange={(o) => !o && setRemoving(null)}
          title={t(unlinking ? "extensions.connections.unlinkTitle" : "extensions.connections.removeTitle", {
            service: gone.label,
          })}
          description={t(unlinking ? "extensions.connections.unlinkText" : "extensions.connections.removeText")}
          closeLabel={t("common.close")}
          width={440}
        >
          <DialogFooter>
            <Button onClick={() => setRemoving(null)}>{t("common.cancel")}</Button>
            <Button
              variant="danger"
              onClick={() => {
                const name = gone.name;
                const done = unlinking ? "extensions.connections.unlinked" : "extensions.connections.removed";
                setRemoving(null);
                cred.remove.mutate(name, { onSuccess: () => toast.show(t(done)), onError: failed });
              }}
            >
              {t(unlinking ? "extensions.connections.unlink" : "extensions.connections.remove")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
      {rotating && identity && (
        <Dialog
          open
          onOpenChange={(o) => !o && !cred.rotate.isPending && setRotating(false)}
          title={t("extensions.connections.rotateTitle", { host: identity.host ?? identity.label })}
          description={t("extensions.connections.rotateText")}
          closeLabel={t("common.close")}
          width={440}
        >
          <DialogFooter>
            <Button onClick={() => setRotating(false)} disabled={cred.rotate.isPending}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              loading={cred.rotate.isPending}
              disabled={cred.rotate.isPending}
              onClick={() =>
                cred.rotate.mutate(undefined, {
                  onSuccess: () => {
                    setRotating(false);
                    toast.show(t("extensions.connections.rotated", { host: identity.host ?? identity.label }));
                  },
                  onError: failed,
                })
              }
            >
              {t("extensions.connections.rotate")}
            </Button>
          </DialogFooter>
        </Dialog>
      )}
      {linkOut && <LinkOutDialog href={linkOut} onClose={() => setLinkOut(null)} />}
      {vaultItem && <VaultItemFromHere itemId={vaultItem} onClose={() => setVaultItem(null)} />}
    </>
  );
}

/**
 * One outside service: its name and host, its state (an icon and words in the state's tone), and for who manages
 * credentials who added the key, who may use it and what they may do with it.
 */
function ConnectionRow({
  c,
  item,
  busy,
  onAdd,
  onPick,
  onRemove,
  onVault,
  onConfirm,
}: {
  c: ExtensionConnection;
  /** The key's Vault item, for who manages credentials. */
  item: VaultItem | null;
  busy: boolean;
  onAdd: (replacing: boolean) => void;
  onPick: () => void;
  onRemove: () => void;
  onVault: (itemId: string) => void;
  onConfirm: (account: string) => void;
}) {
  const { t, i18n } = useTranslation();
  const status = connectionStatus(t, c);
  const w = c.workspace;
  // v1 keeps a pasted workspace key (ADR 0276 §15): the other kinds come later and offer nothing yet.
  const pastes = c.needs.workspace === "paste";
  return (
    <li className="ext-conn">
      <span className="ext-conn__head">
        <span className="ext-conn__name">{c.label}</span>
        <span className="ext-conn__host">{c.host ?? t("extensions.connections.notSet")}</span>
      </span>
      <span className="ext-conn__status ac-iconline" data-tone={status.tone}>
        <Icon name={status.icon} size={14} />
        <span>{status.text}</span>
      </span>
      {w?.setBy && c.canManage && (
        <span className="ext-conn__note">
          {t("extensions.connections.setBy", { name: w.setBy.name, date: formatShortDate(i18n.language, w.setAt) })}
          {w.source ? ` · ${t("extensions.connections.keptIn", { source: w.source })}` : ""}
        </span>
      )}
      {item && <WhoMayUse item={item} />}
      {pastes && !w && (
        <span className="ext-conn__note">
          {t(c.canManage ? "extensions.connections.connectNow" : "extensions.connections.askManager", {
            service: c.label,
          })}
        </span>
      )}
      {pastes && c.canManage && (
        <Locked when={busy}>
          <span className="ext-conn__actions">
            {!w ? (
              <>
                <Button size="sm" variant="primary" icon="key" onClick={() => onAdd(false)}>
                  {t("extensions.connections.add")}
                </Button>
                <Button size="sm" onClick={onPick}>
                  {t("extensions.connections.useSaved")}
                </Button>
              </>
            ) : (
              <>
                {w.pendingAccount && (
                  <Button size="sm" variant="primary" loading={busy} onClick={() => onConfirm(w.pendingAccount ?? "")}>
                    {t("extensions.connections.confirm", { account: w.pendingAccount })}
                  </Button>
                )}
                {/* A key a password manager keeps is replaced there: it reads the new value itself. */}
                {!w.source && (
                  <Button size="sm" icon="key" onClick={() => onAdd(true)}>
                    {t("extensions.connections.replace")}
                  </Button>
                )}
                {w.itemId && (
                  <Button size="sm" onClick={() => onVault(w.itemId ?? "")}>
                    {t("extensions.connections.openInVault")}
                  </Button>
                )}
                <Button size="sm" variant="ghost" icon="trash" onClick={onRemove}>
                  {t(w.picked ? "extensions.connections.unlink" : "extensions.connections.remove")}
                </Button>
              </>
            )}
          </span>
        </Locked>
      )}
    </li>
  );
}

/**
 * Who may use a key, in the Vault's own sentence ("Every agent can use it when anyone in the workspace asks."), the
 * same rule the server applies to screens and agents (ADR 0276 §3B.4); "Open in the Vault" changes it there.
 */
function WhoMayUse({ item }: { item: VaultItem }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const dir = useDirectory(org.id);
  return <span className="ext-conn__note">{accessSentence(t, i18n.language, dir, item.scope, item.access)}</span>;
}

/** "Who is asking" (ADR 0276 §6.6): what the service learns, its key info to paste there, and a new key. */
function IdentityBlock({
  host,
  info,
  onRotate,
}: {
  host: string;
  info: NonNullable<ExtensionConnection["identityKey"]>;
  onRotate: () => void;
}) {
  const { t } = useTranslation();
  const toast = useToast();
  return (
    <section className="ext-conn__identity" aria-label={t("extensions.connections.identityTitle", { host })}>
      <span className="ext-conn__name">{t("extensions.connections.identityTitle", { host })}</span>
      <span className="ext-conn__note">{t("extensions.connections.identityText", { host })}</span>
      <span className="ext-conn__actions">
        <Button
          size="sm"
          icon="copy"
          onClick={() =>
            void copyText(JSON.stringify(info, null, 2), () =>
              toast.show(t("extensions.connections.identityCopied", { host })),
            )
          }
        >
          {t("extensions.connections.copyIdentity")}
        </Button>
        <Button size="sm" icon="refresh" onClick={onRotate}>
          {t("extensions.connections.rotate")}
        </Button>
      </span>
    </section>
  );
}

/**
 * "Use a saved key": the team's keys in the Vault not yet used by an extension, each with where it is kept; picking
 * one asks whether to keep it for this service only (on by default), then binds it.
 */
function PickKeyDialog({
  c,
  busy,
  error,
  onPick,
  onClose,
}: {
  c: ExtensionConnection;
  busy: boolean;
  error: string | null;
  onPick: (itemId: string, boundOnly: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const vault = useVault(org.id);
  const [chosen, setChosen] = useState<VaultItem | null>(null);
  const [only, setOnly] = useState(true);
  const onlyId = useId();
  const keys = (vault.data?.items ?? []).filter(
    (i) => i.kind === "key" && i.scope === "team" && !i.boundTo && !i.missing && i.hasSecret,
  );
  const where = (i: VaultItem) =>
    [i.sourceName ? t("extensions.connections.keptIn", { source: i.sourceName }) : null, i.keyName]
      .filter(Boolean)
      .join(" · ");
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      title={t("extensions.connections.pickTitle", { service: c.label })}
      description={c.host ? t("extensions.connections.sentOnlyTo", { host: c.host }) : undefined}
      closeLabel={t("common.close")}
      width={480}
    >
      <Locked when={busy}>
        <DialogBody>
          {!chosen ? (
            vault.isLoading ? (
              <LoadingList count={2} />
            ) : keys.length === 0 ? (
              <p className="muted">{t("extensions.connections.noSaved")}</p>
            ) : (
              <ul className="ext-conn__picks" aria-label={t("extensions.connections.pickTitle", { service: c.label })}>
                {keys.map((i) => (
                  <li key={i.id}>
                    <button type="button" className="ext-conn__pick" onClick={() => setChosen(i)}>
                      <span className="ext-conn__name">{i.title}</span>
                      <span className="ext-conn__note">{where(i)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            )
          ) : (
            <div className="ext-conn__chosen">
              <span className="ext-conn__name">{chosen.title}</span>
              <span className="ext-conn__note">{where(chosen)}</span>
              <span className="ext-conn__only">
                <Checkbox id={onlyId} checked={only} onCheckedChange={setOnly} />
                <label htmlFor={onlyId}>
                  {t("extensions.connections.onlyFor", { service: c.label })}
                  <small>{t("extensions.connections.onlyForText")}</small>
                </label>
              </span>
              <SettingNote icon="info">{t("extensions.connections.keyShared", { service: c.label })}</SettingNote>
              {busy && (
                <SettingNote icon="clock" live>
                  {t("extensions.connections.checking")}
                </SettingNote>
              )}
              {error && (
                <p className="ext-conn__error" role="alert">
                  {error}
                </p>
              )}
            </div>
          )}
        </DialogBody>
      </Locked>
      <DialogFooter>
        {chosen ? (
          <>
            <Button onClick={() => setChosen(null)} disabled={busy}>
              {t("common.back")}
            </Button>
            <Button variant="primary" loading={busy} disabled={busy} onClick={() => onPick(chosen.id, only)}>
              {t("extensions.connections.useThis")}
            </Button>
          </>
        ) : (
          <Button onClick={onClose}>{t("common.cancel")}</Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

/** "Where to get it": the address whole, opened only if the person says so (as a screen's links are). */
function LinkOutDialog({ href, onClose }: { href: string; onClose: () => void }) {
  const { t } = useTranslation();
  const host = new URL(href).host;
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && onClose()}
      title={t("extensions.screen.linkTitle", { host })}
      closeLabel={t("common.close")}
      width={480}
    >
      <DialogBody>
        <p className="ext-link-out">{href}</p>
        <p className="small muted">{t("extensions.screen.linkText")}</p>
      </DialogBody>
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="primary"
          icon="external"
          onClick={() => {
            window.open(href, "_blank", "noopener,noreferrer");
            onClose();
          }}
        >
          {t("extensions.screen.linkOpen")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** "Open in the Vault": the item's own page, here, with who may use it. */
function VaultItemFromHere({ itemId, onClose }: { itemId: string; onClose: () => void }) {
  const { org } = useOrg();
  const vault = useVault(org.id);
  if (!vault.data) return null;
  return <VaultItemDialog itemId={itemId} overview={vault.data} onClose={onClose} />;
}
