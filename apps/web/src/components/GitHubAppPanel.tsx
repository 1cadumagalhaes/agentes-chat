import type { GitHubAppInstallation } from "@agenteschat/client";
import {
  useConnections,
  useGitHubApp,
  useInstallGitHubApp,
  useRemoveGitHubApp,
  useRemoveGitHubAppSettings,
  useStartGitHubAppManifest,
  useStartGitHubLink,
} from "@agenteschat/client";
import { GITHUB_APP_AUTH } from "@agenteschat/client/lib/connected";
import {
  githubAppName,
  githubAppPanel,
  githubMeText,
  installationReach,
  isGitHubLogin,
  removedText,
  removeInstallationText,
} from "@agenteschat/client/lib/github-app";
import { can } from "@agenteschat/client/lib/permissions";
import {
  Button,
  Chip,
  Dialog,
  DialogBody,
  DialogFooter,
  Field,
  Icon,
  InfoHint,
  Input,
  List,
  Locked,
  Segmented,
} from "@agenteschat/ui";
import { useState } from "react";
import { useTranslation } from "react-i18next";
import { useOrg } from "@/components/org-context";
import { inDesktopApp, oauthReturnPath } from "@/lib/desktop";
import { navigateAway } from "@/lib/navigate";
import { useToast } from "@/lib/toast";

/** A GitHub organization's login typed: the example in its field, the same one the field's help names. */
const EXAMPLE_ORG = "acme";

/**
 * Where GitHub sends the person back: the install's and the manifest's returns land on Conectores, in the desktop app's
 * window when it started there (`desktop`: linking a GitHub account always finishes in the browser).
 */
const connectorsPath = (orgId: string, desktop = true) => {
  const path = `/org/${orgId}/settings/connectors`;
  return desktop ? oauthReturnPath(path) : path;
};

/** The server's app's own page in Conectores, where creating it lands: its logo and who owns it come next. */
const SERVER_APP_PAGE = "?service=on:github-app";

/**
 * Links the person's GitHub account through the server's GitHub App (its own sign-in), so their comments on GitHub
 * wake agents. The desktop app opens GitHub in the system browser, which goes with a one-time sign-in.
 */
export function useLinkGitHub() {
  const start = useStartGitHubLink();
  return {
    pending: start.isPending,
    run: (returnTo: string) =>
      start.mutate({ returnTo, handover: inDesktopApp() }, { onSuccess: (url) => navigateAway(url) }),
  };
}

/**
 * Settings → Conectores: the GitHub accounts where the organization installed the agentes.chat app (ADR 0033, 0156).
 * Where it is installed, agents act on GitHub as the app. Each account opens its page on GitHub (Gerenciar no GitHub,
 * where its repositories are picked), and Remover uninstalls it there too. Only installations made from here count
 * for this organization. Hidden when the server has no app and nothing is installed, except for the admins whose
 * server owner can make one.
 */
export function GitHubAppPanel({ onConnectAccount }: { onConnectAccount: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const admin = can(org, "manage_connectors");
  const info = useGitHubApp(org.id);
  const connections = useConnections(org.id);
  const install = useInstallGitHubApp(org.id);
  const [removing, setRemoving] = useState<GitHubAppInstallation | null>(null);
  const github = connections.data?.find((c) => c.connector === "github" && !c.revokedAt);
  const panel = githubAppPanel(info.data, admin, github);
  const link = useLinkGitHub();
  if (!panel) return null;
  const me = info.data?.me;
  const meText = panel.installations.length > 0 ? githubMeText(t, me) : null;
  const alone = github?.authType === GITHUB_APP_AUTH && panel.installations.length === 1;
  return (
    <section className="gh-app" aria-labelledby="sec-github-app">
      <div className="gh-app__head">
        <div className="ac-hintline">
          <h3 id="sec-github-app" className="ac-card__title">
            {t("githubApp.title")}
          </h3>
          <InfoHint name={t("common.about", { label: t("githubApp.title") })}>
            {t("githubApp.text", { org: org.name })}
          </InfoHint>
        </div>
        {panel.install && (
          <Button
            size="sm"
            icon="plus"
            loading={install.isPending}
            disabled={install.isPending}
            onClick={() => install.mutate(connectorsPath(org.id), { onSuccess: (url) => navigateAway(url) })}
          >
            {t(panel.install === "first" ? "githubApp.install" : "githubApp.installMore")}
          </Button>
        )}
      </div>
      {panel.installations.length > 0 ? (
        <List aria-label={t("githubApp.title")}>
          {panel.installations.map((i) => (
            <div key={i.id} className="ac-list__row">
              <span className="list-col">
                <span className="list-title">
                  <span>{i.accountLogin}</span>
                  <Chip icon={i.suspended ? "waiting" : "check"} tone={i.suspended ? "waiting" : "done"}>
                    {installationReach(t, i)}
                  </Chip>
                </span>
              </span>
              {admin && (
                <span className="ac-acts">
                  {i.manageUrl && (
                    <Button asChild size="sm">
                      <a
                        href={i.manageUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={t("githubApp.manageName", { account: i.accountLogin })}
                      >
                        <Icon name="external" size={14} />
                        {t("githubApp.manage")}
                      </a>
                    </Button>
                  )}
                  <Button
                    variant="link"
                    aria-label={t("githubApp.removeName", { account: i.accountLogin })}
                    onClick={() => setRemoving(i)}
                  >
                    {t("githubApp.remove")}
                  </Button>
                </span>
              )}
            </div>
          ))}
        </List>
      ) : (
        <p className="small muted">
          {panel.ownerHint
            ? t("githubApp.ownerHint")
            : panel.usingAccount
              ? t("githubApp.usingAccount", { account: panel.usingAccount })
              : t("githubApp.none")}
        </p>
      )}
      {panel.polled && <p className="small muted">{t("githubApp.polled")}</p>}
      {/* Only a linked GitHub account's comments on GitHub wake agents. */}
      {meText && <p className="small muted">{meText}</p>}
      {meText && me?.linked === false && info.data?.installable && (
        <span className="ac-acts">
          <Button
            size="sm"
            variant="ghost"
            icon="link"
            loading={link.pending}
            disabled={link.pending}
            onClick={() => link.run(connectorsPath(org.id, false))}
          >
            {t("githubApp.me.link")}
          </Button>
        </span>
      )}
      {panel.connectAccount && (
        <span className="ac-acts">
          <Button size="sm" variant="ghost" icon="plus" onClick={onConnectAccount}>
            {t("githubApp.connectAccount")}
          </Button>
        </span>
      )}
      <RemoveInstallationDialog installation={removing} alone={alone} onClose={() => setRemoving(null)} />
    </section>
  );
}

/** "Remover o app de acme?": it is uninstalled on GitHub too, and the last one of the app alone takes GitHub away. */
function RemoveInstallationDialog({
  installation,
  alone,
  onClose,
}: {
  installation: GitHubAppInstallation | null;
  alone: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const toast = useToast();
  const remove = useRemoveGitHubApp(org.id);
  const account = installation?.accountLogin ?? "";
  return (
    <Dialog
      open={installation !== null}
      onOpenChange={(o) => !o && onClose()}
      title={t("githubApp.removeTitle", { account })}
      description={installation ? removeInstallationText(t, account, alone) : undefined}
      closeLabel={t("common.close")}
      width={440}
    >
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          disabled={remove.isPending}
          loading={remove.isPending}
          onClick={() => {
            if (!installation) return;
            const manageUrl = installation.manageUrl;
            remove.mutate(installation.id, {
              onSuccess: ({ uninstalled }) => {
                // GitHub didn't confirm it: the installation's page there is the way out.
                if (uninstalled || !manageUrl) toast.show(removedText(t, account, uninstalled));
                else
                  toast.show(removedText(t, account, false), "warning", {
                    label: t("githubApp.openPage"),
                    run: () => window.open(manageUrl, "_blank", "noopener,noreferrer"),
                  });
                onClose();
              },
            });
          }}
        >
          {t("githubApp.remove")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

/** Creating this server's GitHub app: `run` asks who owns it on GitHub first, in `dialog`. */
export function useCreateServerApp() {
  const [open, setOpen] = useState(false);
  return {
    run: () => setOpen(true),
    dialog: <CreateServerAppDialog open={open} onClose={() => setOpen(false)} />,
  };
}

/**
 * "Criar o app do GitHub": under the owner's own GitHub account, or an organization of theirs (its bot then isn't
 * mistaken for them), named after the workspace. Then this server's page sends the manifest to GitHub, which comes
 * back to the app's page in Conectores. The desktop app opens that page in the system browser, which has no session of
 * ours: it goes with a one-time sign-in.
 */
function CreateServerAppDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const { org } = useOrg();
  const start = useStartGitHubAppManifest();
  const [owner, setOwner] = useState<"mine" | "org">("mine");
  const [login, setLogin] = useState("");
  const [touched, setTouched] = useState(false);
  const orgLogin = login.trim();
  const invalid = owner === "org" && !isGitHubLogin(orgLogin);
  const submit = () => {
    setTouched(true);
    if (invalid) return;
    start.mutate(
      {
        returnTo: `${connectorsPath(org.id)}${SERVER_APP_PAGE}`,
        handover: inDesktopApp(),
        ...(owner === "org" ? { org: orgLogin } : {}),
        name: githubAppName(t, org.name),
      },
      { onSuccess: (url) => navigateAway(url) },
    );
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => !o && onClose()}
      title={t("githubApp.create.title")}
      description={t("githubApp.server.without")}
      closeLabel={t("common.close")}
      width={440}
    >
      <form
        style={{ display: "contents" }}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <Locked when={start.isPending}>
          <DialogBody>
            <Field label={t("githubApp.create.owner")} group>
              <Segmented
                label={t("githubApp.create.owner")}
                value={owner}
                onValueChange={(v) => setOwner(v === "org" ? "org" : "mine")}
                options={[
                  { value: "mine", label: t("githubApp.create.mine") },
                  { value: "org", label: t("githubApp.create.org") },
                ]}
              />
            </Field>
            {owner === "org" && (
              <Field
                label={t("githubApp.create.orgLabel")}
                example={t("githubApp.create.orgHelp")}
                error={touched && invalid ? t("githubApp.create.orgHelp") : undefined}
              >
                <Input
                  value={login}
                  onChange={(e) => setLogin(e.target.value)}
                  placeholder={EXAMPLE_ORG}
                  autoComplete="off"
                  spellCheck={false}
                />
              </Field>
            )}
          </DialogBody>
        </Locked>
        <DialogFooter>
          <Button type="button" onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button type="submit" variant="primary" disabled={start.isPending} loading={start.isPending}>
            {t("githubApp.manifestPage.continue")}
          </Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}

/** "Remove the app": forgets the GitHub app saved in this server's settings, after asking. */
export function RemoveServerAppDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const remove = useRemoveGitHubAppSettings();
  const toast = useToast();
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      title={t("githubApp.server.removeTitle")}
      description={t("githubApp.server.removeText")}
      closeLabel={t("common.close")}
      width={440}
    >
      <DialogFooter>
        <Button onClick={onClose}>{t("common.cancel")}</Button>
        <Button
          variant="danger"
          disabled={remove.isPending}
          loading={remove.isPending}
          onClick={() =>
            remove.mutate(undefined, {
              onSuccess: () => {
                onClose();
                toast.show(t("githubApp.server.removed"));
              },
            })
          }
        >
          {t("githubApp.server.remove")}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}
