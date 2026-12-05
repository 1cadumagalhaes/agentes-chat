import type { VaultAccess, VaultItem, VaultItemKind, VaultScope } from "@agenteschat/client";
import { modeKey } from "@agenteschat/client/lib/workspace-mode";
import {
  Button,
  DetailsDialog,
  DetailsSection,
  Field,
  Icon,
  Input,
  Locked,
  Segmented,
  Select,
  SettingNote,
} from "@agenteschat/ui";
import { useId, useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { useVaultItemActions } from "./data";
import { DEFAULT_MATCH, defaultAccess, hostOf, KIND_ICON, vaultOrigin } from "./lib";
import { AccessBlock } from "./VaultAccess";
import { cleanContact, draftErrors, type ItemDraft, ItemFields, VaultTile } from "./VaultItemDialog";
import "@/pages/issues.css";
import "./vault.css";

/*
 * "New item" (ADR 0144): an item's own page, empty. What to save (a login, a key, contact details) and its fields on
 * the left; who may use it beside them, where an item's page shows who has access. A personal item starts usable by
 * any of its owner's agents when the owner asks; a team one starts seen by everyone and used by no agent until someone
 * picks them.
 */

const EMPTY: ItemDraft = {
  title: "",
  description: "",
  website: "",
  match: DEFAULT_MATCH,
  username: "",
  keyName: "",
  contact: {},
};

export function VaultNewDialog({
  canManageTeam,
  scope: startScope,
  onClose,
  initial,
  onImportEnv,
  onCreated,
}: {
  canManageTeam: boolean;
  /** The tab it was opened from. */
  scope: VaultScope;
  /** A key the chat caught on its way out: the form opens on it. */
  initial?: { keyName: string; secret: string };
  onClose: () => void;
  /** Leaves this form for "Import .env", offered while the item is a key. */
  onImportEnv?: () => void;
  /** Saved: the caller says so (a toast), in its own words. */
  onCreated: (item: VaultItem) => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const actions = useVaultItemActions(org.id);
  const [kind, setKind] = useState<VaultItemKind>(initial ? "key" : "login");
  const [draft, setDraft] = useState<ItemDraft>(initial ? { ...EMPTY, keyName: initial.keyName } : EMPTY);
  const [secret, setSecret] = useState(initial?.secret ?? "");
  const [scope, setScope] = useState<VaultScope>(canManageTeam ? startScope : "personal");
  const [access, setAccess] = useState<VaultAccess>(() => defaultAccess(canManageTeam ? startScope : "personal"));
  const [tried, setTried] = useState(false);
  const formId = useId();
  const check = () => draftErrors(t, kind, draft, secret, kind !== "contact");
  const errors = tried ? check() : {};

  const pickScope = (next: VaultScope) => {
    setScope(next);
    // Each scope's own starting access: what a team item means differs from a personal one.
    setAccess(defaultAccess(next));
  };
  const save = async () => {
    setTried(true);
    if (Object.keys(check()).length > 0) return;
    const title =
      draft.title.trim() ||
      (kind === "login" ? (hostOf(vaultOrigin(draft.website)) ?? "") : kind === "key" ? draft.keyName.trim() : "");
    const item = await actions.create({
      kind,
      scope,
      title,
      description: draft.description.trim() || undefined,
      ...(kind === "login"
        ? {
            website: vaultOrigin(draft.website) ?? draft.website.trim(),
            match: draft.match,
            username: draft.username.trim() || undefined,
            secret,
          }
        : kind === "key"
          ? { keyName: draft.keyName.trim(), secret }
          : { contact: cleanContact(draft.contact) }),
      access,
    });
    if (item) onCreated(item);
  };

  return (
    <DetailsDialog
      open
      onOpenChange={(o) => !o && onClose()}
      closeLabel={t("common.close")}
      className="vlt-details"
      size="lg"
      title={t("vault.new.title")}
      icon={<VaultTile kind={kind} size="lg" />}
      subtitle={t("vault.new.text")}
      footer={
        <>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          {/* The form's own button, from the footer: Enter in a field saves too. */}
          <Button type="submit" form={formId} variant="primary" loading={actions.creating} disabled={actions.creating}>
            {t("vault.new.save")}
          </Button>
        </>
      }
    >
      <div className="vlt-layout">
        <Locked when={actions.creating}>
          <form
            id={formId}
            className="vlt-details__main"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {/* One line to choose what to save: the list says what each kind is (ADR 0144). */}
            <Field label={t("vault.new.what")}>
              <Select<VaultItemKind>
                value={kind}
                onValueChange={(k) => {
                  setKind(k);
                  setTried(false);
                }}
                options={(["login", "key", "contact"] as const).map((k) => ({
                  value: k,
                  label: t(`vault.kind.${k}`),
                  description: t(`vault.kind.${k}Text`),
                  leading: <Icon name={KIND_ICON[k]} size={16} />,
                }))}
                renderValue={(o) => (
                  <span className="ac-iconline">
                    <Icon name={KIND_ICON[o.value]} size={16} />
                    <span>{o.label}</span>
                  </span>
                )}
              />
            </Field>
            {kind === "key" && onImportEnv && (
              <Button size="sm" icon="upload" className="vlt-new__env" onClick={onImportEnv}>
                {t("vault.env.open")}
              </Button>
            )}
            <ItemFields
              kind={kind}
              draft={draft}
              onDraft={(p) => setDraft((d) => ({ ...d, ...p }))}
              readOnly={false}
              errors={errors}
              secret={
                kind === "contact" ? null : (
                  <Field
                    label={t(kind === "login" ? "vault.field.password" : "vault.field.value")}
                    error={errors.secret}
                  >
                    <Input
                      type="password"
                      value={secret}
                      autoComplete="new-password"
                      spellCheck={false}
                      onChange={(e) => setSecret(e.target.value)}
                      data-1p-ignore
                    />
                  </Field>
                )
              }
            />
          </form>
          {/* Who may use it, where an item's page shows who has access (ADR 0144 §7): Personal or Team first. */}
          <aside className="vlt-aside">
            <DetailsSection title={t("vault.access.title")}>
              <Segmented<VaultScope>
                block
                label={t("vault.new.who")}
                value={scope}
                onValueChange={pickScope}
                options={[
                  { value: "personal", label: t("vault.scope.personal") },
                  { value: "team", label: t(modeKey(org, "vault.scope.team")), disabled: !canManageTeam },
                ]}
              />
              {!canManageTeam && <SettingNote icon="lock">{t(modeKey(org, "vault.new.teamLocked"))}</SettingNote>}
              <AccessBlock
                scope={scope}
                access={access}
                editable
                onChange={(next) => {
                  setAccess(next);
                  return true;
                }}
              />
            </DetailsSection>
          </aside>
        </Locked>
      </div>
    </DetailsDialog>
  );
}

/** One field of a key an extension's outside service takes (ADR 0276 §3B.6). */
export interface BoundKeyPart {
  name: string;
  label: string;
  secret: boolean;
  help: string | null;
}

/**
 * "Add key" for an extension's outside service (ADR 0276 §7.4): this form in a fixed mode, a team key kept for that
 * service only. Where it is sent is shown and can't change; one field per part the package declares; who may use it
 * beside them (everyone by default). The values typed are sent once and cleared after the request, whatever it says;
 * a refusal stays here as the field's error. `replacing`: a new value for the key already there, whose access stays.
 */
export function VaultBoundKeyDialog({
  service,
  host,
  parts,
  help,
  replacing,
  busy,
  error,
  onWhere,
  onSave,
  onClose,
}: {
  service: string;
  host: string | null;
  parts: BoundKeyPart[];
  help: string | null;
  replacing: boolean;
  busy: boolean;
  error: string | null;
  /** "Where to get it": the caller opens the address through the app's link confirmation. */
  onWhere?: () => void;
  onSave: (values: Record<string, string>, access: VaultAccess | undefined) => Promise<void>;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [values, setValues] = useState<Record<string, string>>({});
  const [access, setAccess] = useState<VaultAccess>(() => defaultAccess("team"));
  const [tried, setTried] = useState(false);
  const formId = useId();
  const missing = parts.find((p) => !(values[p.name] ?? "").trim());
  const save = async () => {
    setTried(true);
    if (missing) return;
    const sent = values;
    // Sent once: nothing typed stays in the form after the request (ADR 0276 §7.4).
    setValues({});
    setTried(false);
    await onSave(sent, replacing ? undefined : access);
  };
  return (
    <DetailsDialog
      open
      onOpenChange={(o) => !o && !busy && onClose()}
      closeLabel={t("common.close")}
      className="vlt-details"
      size={replacing ? "md" : "lg"}
      title={t(replacing ? "extensions.connections.replaceTitle" : "extensions.connections.addTitle", { service })}
      icon={<VaultTile kind="key" size="lg" />}
      subtitle={host ? t("extensions.connections.sentOnlyTo", { host }) : undefined}
      footer={
        <>
          <Button onClick={onClose} disabled={busy}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" form={formId} variant="primary" loading={busy} disabled={busy}>
            {t("extensions.connections.save")}
          </Button>
        </>
      }
    >
      <div className="vlt-layout">
        <Locked when={busy}>
          <form
            id={formId}
            className="vlt-details__main"
            onSubmit={(e) => {
              e.preventDefault();
              void save();
            }}
          >
            {help && <p className="vlt-bound-key__help">{help}</p>}
            {onWhere && (
              <Button size="sm" icon="external" className="vlt-bound-key__where" onClick={onWhere}>
                {t("extensions.connections.whereToGet")}
              </Button>
            )}
            {parts.map((p, i) => (
              <Field
                key={p.name}
                label={p.label}
                hint={p.help && p.help !== help ? { name: p.label, text: p.help } : undefined}
                error={
                  tried && missing?.name === p.name
                    ? t("extensions.connections.partMissing", { part: p.label })
                    : i === 0 && error
                      ? error
                      : undefined
                }
              >
                <Input
                  type={p.secret ? "password" : "text"}
                  value={values[p.name] ?? ""}
                  autoComplete="off"
                  spellCheck={false}
                  onChange={(e) => {
                    const next = e.target.value;
                    setValues((v) => ({ ...v, [p.name]: next }));
                  }}
                  data-1p-ignore
                />
              </Field>
            ))}
            <SettingNote icon="lock">{t("extensions.connections.onlyForNote", { service })}</SettingNote>
            <SettingNote icon="info">{t("extensions.connections.keyShared", { service })}</SettingNote>
            {busy && (
              <SettingNote icon="clock" live>
                {t("extensions.connections.checking")}
              </SettingNote>
            )}
          </form>
          {!replacing && (
            <aside className="vlt-aside">
              <DetailsSection title={t("extensions.connections.whoMayUse")}>
                <AccessBlock
                  scope="team"
                  access={access}
                  editable
                  onChange={(next) => {
                    setAccess(next);
                    return true;
                  }}
                />
              </DetailsSection>
            </aside>
          )}
        </Locked>
      </div>
    </DetailsDialog>
  );
}
