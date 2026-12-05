import {
  type ExtensionConnection,
  type ExtensionSummary,
  useExtensionConnections,
  useExtensions,
  useRemoveExtension,
  useSetExtensionStatus,
} from "@agenteschat/client";
import { connectionNeedsSomeone, connectionStatus } from "@agenteschat/client/lib/extensions";
import { can } from "@agenteschat/client/lib/permissions";
import { settingsSectionTextKey } from "@agenteschat/client/lib/personal-view";
import {
  Button,
  Dialog,
  DialogBody,
  DialogFooter,
  EmptyState,
  Icon,
  List,
  Locked,
  Menu,
  MenuItem,
  PageHeader,
} from "@agenteschat/ui";
import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { ErrorState, LoadingList } from "@/components/Loading";
import { useOrg } from "@/components/org-context";
import { useRightHandLook } from "@/hooks/useRightHandLook";
import { useToast } from "@/lib/toast";
import { atoIcon } from "./ato-icons";
import { ExtensionAgentsDialog } from "./ExtensionAgents";
import { ExtensionConnectionsDialog } from "./ExtensionConnections";
import { InstallExtensionDialog } from "./InstallExtension";
import { extensionErrorText } from "./words";
import "./extensions.css";

/**
 * Settings › Connectors › Extensions (ADR 0275): the workspace's `.agentes` packages, for who manages connectors.
 * Installing shows what a package may do before anything is stored; an update asks again only for what is new. Turning
 * one off rests its screens and tools and keeps its records; removing it takes its records and every agent's access.
 * Who manages credentials opens it too, for its services' keys (ADR 0276 §7.4): the installs that are on, each with
 * its services, and none of the rest.
 */
export function ExtensionsSection() {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const list = useExtensions(org.id, i18n.language);
  const look = useRightHandLook();
  const toast = useToast();
  const status = useSetExtensionStatus(org.id);
  const [installing, setInstalling] = useState<ExtensionSummary | "new" | null>(null);
  const [agentsOf, setAgentsOf] = useState<ExtensionSummary | null>(null);
  const [servicesOf, setServicesOf] = useState<{ ext: ExtensionSummary; adding?: string } | null>(null);
  const [removing, setRemoving] = useState<ExtensionSummary | null>(null);
  const items = list.data ?? [];
  const mayGrant = can(org, "manage_agents");
  // Installing, updating, turning off and removing; the server checks each again.
  const manages = can(org, "manage_connectors");
  const turn = (ext: ExtensionSummary, on: boolean) =>
    status.mutate(
      { extensionId: ext.id, status: on ? "active" : "disabled", locale: i18n.language },
      {
        onSuccess: () =>
          toast.show(t(on ? "extensions.settings.turnedOn" : "extensions.settings.turnedOff", { name: ext.name })),
        onError: (err) => toast.show(extensionErrorText(t, err, i18n.language), "error"),
      },
    );
  const install = (
    <Button variant="primary" icon="plus" onClick={() => setInstalling("new")}>
      {t("extensions.settings.install")}
    </Button>
  );
  return (
    <>
      {/* The section's own header, its main action at the title's end (as the Vault's): a row of its own under the
          title left the button alone over the list. With nothing installed the empty state holds it instead. */}
      <PageHeader
        level={2}
        title={t("settings.section.extensions")}
        meta={t(settingsSectionTextKey(org, "extensions"))}
        actions={manages && items.length > 0 ? install : undefined}
      />
      {list.isLoading ? (
        <LoadingList count={2} trailing />
      ) : list.isError && !list.data ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          size="panel"
          agent={look}
          title={t("extensions.settings.emptyTitle")}
          actions={manages ? install : undefined}
        >
          {t("extensions.settings.empty")}
        </EmptyState>
      ) : (
        <List aria-label={t("settings.section.extensions")}>
          {items.map((ext) => (
            <ExtensionRow
              key={ext.id}
              ext={ext}
              busy={status.isPending && status.variables?.extensionId === ext.id}
              mayGrant={mayGrant}
              manages={manages}
              onAgents={() => setAgentsOf(ext)}
              onServices={(adding) => setServicesOf({ ext, adding })}
              onUpdate={() => setInstalling(ext)}
              onTurn={(on) => turn(ext, on)}
              onRemove={() => setRemoving(ext)}
            />
          ))}
        </List>
      )}
      {installing && (
        <InstallExtensionDialog
          current={installing === "new" ? null : installing}
          onClose={() => setInstalling(null)}
          onInstalled={(ext, updated, changes) => {
            setInstalling(null);
            // A service waiting for the workspace's key opens its place to add it (ADR 0276 §7.3).
            if (keyWanted(ext, updated, changes)) setServicesOf({ ext });
            toast.show(
              t(updated ? "extensions.settings.updated" : "extensions.settings.installed", {
                name: ext.name,
                version: ext.version,
              }),
              "success",
              // Who may give agents its tools goes on from here: the screens are everyone's already.
              mayGrant && !updated && ext.agentLevels.length > 0
                ? { label: t("extensions.settings.chooseAgents"), run: () => setAgentsOf(ext) }
                : undefined,
            );
          }}
        />
      )}
      {agentsOf && <ExtensionAgentsDialog ext={agentsOf} onClose={() => setAgentsOf(null)} />}
      {servicesOf && (
        <ExtensionConnectionsDialog
          ext={servicesOf.ext}
          adding={servicesOf.adding}
          onClose={() => setServicesOf(null)}
        />
      )}
      {removing && <RemoveDialog ext={removing} onClose={() => setRemoving(null)} />}
    </>
  );
}

/**
 * After an install or an update, whether one of its services now waits for the workspace's key (ADR 0276 §3B.7): any
 * after an install; after an update, a service it adds or moves, or one whose key it removed because it now sends it
 * differently.
 */
function keyWanted(ext: ExtensionSummary, updated: boolean, changes: readonly string[]): boolean {
  return ext.connections.some(
    (c) =>
      c.needs.workspace === "paste" &&
      (!updated || changes.includes(`connection:${c.name}`) || changes.includes(`connection.credentials:${c.name}`)),
  );
}

function ExtensionRow({
  ext,
  busy,
  mayGrant,
  manages,
  onAgents,
  onServices,
  onUpdate,
  onTurn,
  onRemove,
}: {
  ext: ExtensionSummary;
  busy: boolean;
  mayGrant: boolean;
  /** Updates, turns off and removes it (`manage_connectors`); else its menu holds only what else this person may do. */
  manages: boolean;
  onAgents: () => void;
  /** Opens its outside services; with a service's name, on adding that one's key. */
  onServices: (adding?: string) => void;
  onUpdate: () => void;
  onTurn: (on: boolean) => void;
  onRemove: () => void;
}) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const on = ext.status === "active";
  const first = ext.pages[0]?.view;
  const label = t("extensions.settings.actions", { name: ext.name });
  // Its services' keys (ADR 0276 §7.4): one that waits on someone is said first in the row, and who manages
  // credentials adds a missing one from here.
  const services = useExtensionConnections(
    org.id,
    ext.id,
    i18n.language,
    on && ext.connections.some((c) => c.needs.workspace),
  );
  const waiting = on ? (services.data ?? []).filter(connectionNeedsSomeone) : [];
  const addable = waiting.find((c) => c.canManage && !c.workspace && c.needs.workspace === "paste");
  const chooses = on && mayGrant && ext.agentLevels.length > 0;
  const lists = on && ext.connections.length > 0;
  const menu = manages || chooses || lists;
  return (
    <div className="ac-list__row ac-mediarow ac-mediarow--row ext-install" data-off={!on || undefined}>
      <span className="ac-mediarow__face ext-install__mark" aria-hidden="true">
        <Icon name={atoIcon(ext.icon)} size={20} />
      </span>
      <span className="ac-mediarow__head">
        <span className="list-title">
          {on && first ? (
            <Link
              to="/org/$orgId/extensions/$extensionId/$view"
              params={{ orgId: org.id, extensionId: ext.id, view: first }}
              className="ext-install__name"
            >
              {ext.name}
            </Link>
          ) : (
            <span className="ext-install__name">{ext.name}</span>
          )}
          {!on && <span className="ext-install__off">{t("extensions.settings.off")}</span>}
        </span>
      </span>
      {/* The row's end sits on the name's line (the face's middle): its "Add key" and its "…" centre there, never
          risen. */}
      {(addable || menu) && (
        <span className="ac-mediarow__end">
          {addable && (
            <Button
              size="sm"
              variant="primary"
              icon="key"
              aria-label={t("extensions.connections.addTitle", { service: addable.label })}
              onClick={() => onServices(addable.name)}
            >
              {t("extensions.connections.add")}
            </Button>
          )}
          {menu && (
            <Menu
              align="end"
              label={label}
              trigger={<Button size="sm" variant="ghost" iconOnly icon="more" aria-label={label} loading={busy} />}
            >
              {chooses && (
                <MenuItem icon="agent" onSelect={onAgents}>
                  {t("extensions.settings.chooseAgents")}
                </MenuItem>
              )}
              {lists && (
                <MenuItem icon="globe" onSelect={() => onServices()}>
                  {t("extensions.settings.services")}
                </MenuItem>
              )}
              {manages && (
                <MenuItem icon="refresh" onSelect={onUpdate}>
                  {t("extensions.settings.update")}
                </MenuItem>
              )}
              {manages &&
                (on ? (
                  <MenuItem icon="pause" onSelect={() => onTurn(false)}>
                    {t("extensions.settings.turnOff")}
                  </MenuItem>
                ) : (
                  <MenuItem icon="play" onSelect={() => onTurn(true)}>
                    {t("extensions.settings.turnOn")}
                  </MenuItem>
                ))}
              {manages && (
                <MenuItem icon="trash" danger onSelect={onRemove}>
                  {t("extensions.settings.remove")}
                </MenuItem>
              )}
            </Menu>
          )}
        </span>
      )}
      <span className="ac-mediarow__body small muted">
        {waiting.map((c) => (
          <ServiceState key={c.name} c={c} />
        ))}
        <ExtensionFacts ext={ext} />
      </span>
    </div>
  );
}

/** A service that waits on someone, in the row: its name and state, an icon and words in the state's tone. */
function ServiceState({ c }: { c: ExtensionConnection }) {
  const { t } = useTranslation();
  const status = connectionStatus(t, c, { place: "row" });
  return (
    <span className="ext-install__state ac-iconline" data-tone={status.tone}>
      <Icon name={status.icon} size={14} />
      <span>{`${c.label} · ${status.text}`}</span>
    </span>
  );
}

/**
 * Who publishes it, its version, and whether its publisher signed it (unsigned in the attention color), as one line:
 * the row's body stacks its children.
 */
function ExtensionFacts({ ext }: { ext: ExtensionSummary }) {
  const { t } = useTranslation();
  return (
    <span>
      {[ext.publisher.name, t("extensions.review.version", { version: ext.version })].join(" · ")}
      {" · "}
      {ext.signed ? (
        <span title={ext.signed.fingerprint}>{t("extensions.settings.signed")}</span>
      ) : (
        <span className="ext-install__unsigned">{t("extensions.settings.unsigned")}</span>
      )}
    </span>
  );
}

/** Removing: its records go and every agent's access with them. Turning it off keeps both, said here as the way out. */
function RemoveDialog({ ext, onClose }: { ext: ExtensionSummary; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const remove = useRemoveExtension(org.id);
  return (
    <Dialog
      open
      onOpenChange={(o) => !o && !remove.isPending && onClose()}
      title={t("extensions.settings.removeTitle", { name: ext.name })}
      closeLabel={t("common.close")}
      width={440}
    >
      <Locked when={remove.isPending}>
        <DialogBody>
          <p>{t("extensions.settings.removeText")}</p>
        </DialogBody>
      </Locked>
      <DialogFooter>
        <Button onClick={onClose} disabled={remove.isPending}>
          {t("common.cancel")}
        </Button>
        <Button
          variant="danger"
          loading={remove.isPending}
          disabled={remove.isPending}
          onClick={() =>
            remove.mutate(ext.id, {
              onSuccess: () => {
                toast.show(t("extensions.settings.removed", { name: ext.name }));
                onClose();
              },
              onError: (err) => toast.show(extensionErrorText(t, err, i18n.language), "error"),
            })
          }
        >
          {t("extensions.settings.removeAction")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
