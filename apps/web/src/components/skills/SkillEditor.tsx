import type { SkillProposal } from "@agenteschat/client";
import { Alert, Button, diffLines, Field, Icon, Input, Locked, modKey, Textarea } from "@agenteschat/ui";
import { useEffect, useRef } from "react";
import { useTranslation } from "react-i18next";
import { AgentAvatar } from "@/components/AgentAvatar";
import { ProseDiff } from "@/components/ProseDiff";
import { Markdown } from "@/lib/markdown";

/** A skill's text as the editor holds it: what it is for, its steps, and the version it was started from. */
export interface SkillText {
  description: string;
  body: string;
  version: number;
  /** What the person asked Lodi, when the text started as Lodi's proposal ("Editar antes"). */
  words?: string;
}

/** Editar: when to use it, then the text and how it reads side by side (stacked on a phone). */
export function SkillTextEditor({
  value,
  onChange,
  locked,
  fromLink,
}: {
  value: SkillText;
  onChange: (next: SkillText) => void;
  locked: boolean;
  fromLink: boolean;
}) {
  const { t } = useTranslation();
  return (
    <Locked when={locked}>
      <div className="sk-edit">
        <Field label={t("skills.description")} id="sk-edit-desc">
          <Input value={value.description} onChange={(e) => onChange({ ...value, description: e.target.value })} />
        </Field>
        <div className="sk-edit__panes">
          <Field
            label={t("skills.one.text")}
            id="sk-edit-body"
            {...(fromLink
              ? { hint: { name: t("common.about", { label: t("skills.one.text") }), text: t("skills.editLinkNote") } }
              : {})}
          >
            <Textarea
              className="sk-edit__text"
              spellCheck={false}
              value={value.body}
              onChange={(e) => onChange({ ...value, body: e.target.value })}
            />
          </Field>
          <Field label={t("skills.one.preview")} id="sk-edit-preview" group>
            <section className="sk-edit__page sk-one__body" aria-labelledby="sk-edit-preview-label">
              <Markdown source={value.body} />
            </section>
          </Field>
        </div>
      </div>
    </Locked>
  );
}

/** The one save bar under the editor, as the agent page's: Descartar and "Salvar como vN" (⌘S). */
export function SkillSaveBar({
  version,
  saving,
  problem,
  onSave,
  onDiscard,
}: {
  version: number;
  saving: boolean;
  problem: string | null;
  onSave: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const save = useRef(onSave);
  save.current = onSave;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.altKey && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save.current();
      }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);
  return (
    <section className="agp-savebar" aria-label={t("edit.unsaved")}>
      <span
        className="agp-savebar__hint ac-iconline"
        data-bad={problem ? true : undefined}
        role={problem ? "alert" : undefined}
      >
        <Icon name={problem ? "info" : "edit"} size={14} />
        {problem ?? <b>{t("edit.unsaved")}</b>}
      </span>
      <Button variant="ghost" onClick={onDiscard} disabled={saving}>
        {t("edit.discard")}
      </Button>
      <Button
        variant="primary"
        className="agp-savebar__save"
        kbd={[modKey(), "S"]}
        loading={saving}
        disabled={saving}
        onClick={onSave}
      >
        {t("skills.one.saveAs", { version: version + 1 })}
      </Button>
    </section>
  );
}

/** Lodi's proposal: what was asked, the change as a diff, and nothing saved until "Aplicar como vN". */
export function SkillProposalCard({
  proposal,
  current,
  lodi,
  applying,
  error,
  onApply,
  onEdit,
  onDiscard,
}: {
  proposal: SkillProposal & { words: string };
  current: { description: string; body: string; version: number };
  lodi: { id: string | null; name: string; grammar: Record<string, unknown> };
  applying: boolean;
  error: string | null;
  onApply: () => void;
  onEdit: () => void;
  onDiscard: () => void;
}) {
  const { t } = useTranslation();
  const same = proposal.body === current.body && proposal.description === current.description;
  const title = t("skills.one.proposal", lodi.grammar);
  return (
    <section className="sk-choice sk-proposal" aria-label={title}>
      <div className="sk-choice__line ac-actline">
        <span className="sk-choice__text ac-iconline">
          {lodi.id ? <AgentAvatar agentId={lodi.id} name={lodi.name} size="xs" /> : <Icon name="bulb" size={16} />}
          <span>
            {title}
            <small>{t("skills.one.proposalAsked", { words: proposal.words })}</small>
          </span>
        </span>
        <div className="sk-choice__acts">
          <Button variant="ghost" disabled={applying} onClick={onDiscard}>
            {t("edit.discard")}
          </Button>
          {!same && (
            <>
              <Button disabled={applying} onClick={onEdit}>
                {t("skills.one.editFirst")}
              </Button>
              <Button variant="primary" loading={applying} disabled={applying} onClick={onApply}>
                {t("skills.one.applyAs", { version: current.version + 1 })}
              </Button>
            </>
          )}
        </div>
      </div>
      {error && <Alert>{error}</Alert>}
      {same ? (
        <p className="small muted sk-quiet">{t("skills.one.proposalSame")}</p>
      ) : (
        <>
          {proposal.description !== current.description && (
            <ProseDiff
              label={t("skills.description")}
              lines={diffLines([current.description], [proposal.description])}
            />
          )}
          <ProseDiff label={title} lines={diffLines(current.body.split("\n"), proposal.body.split("\n"))} />
        </>
      )}
    </section>
  );
}
