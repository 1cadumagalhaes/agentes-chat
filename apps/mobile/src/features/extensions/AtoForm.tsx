import type { FieldType } from "@agenteschat/ato";
import type { RForm, RFormField } from "@agenteschat/ato/runtime";
import type { TFunction } from "i18next";
import { type ReactNode, useEffect, useReducer } from "react";
import { useTranslation } from "react-i18next";
import { Platform, StyleSheet, TextInput, type TextInputProps, View } from "react-native";
import { Button, GroupedField, GroupedList, GroupedRow, Locked, Text, useFieldText, useTheme } from "@/ui";
import { NEXT_FIELD } from "../settings/parts";
import { Face } from "../shared/Face";
import { useDirectory } from "../shared/hooks";
import { type PickOption, pickOne } from "../shared/PickerSheet";
import { dayChoicesOf, dayOf, momentOf, monthChoices, optionKey, partsOf, timeChoices, typedStep } from "./logic";

/**
 * An extension's form on the phone (ADR 0275 §8), as the app's own forms are: one group of fields, a text field's label
 * over what is typed, a choice, a person, an agent or a day as a row that opens the app's list (a date in two steps, its
 * month and then its day: the app draws no calendar), a yes or no as a switch, and each field's problem under it in
 * red. The form's own button sends it, wide under the group.
 */

/**
 * Typed text kept here while it is typed (`typedStep`): the runtime answers in the next moment, and a field fed only by
 * it would jump its caret. A new value from the screen (a form reset, a cleared search) replaces it.
 */
export function useTyped(value: string, change: (v: string) => void) {
  const [state, step] = useReducer(typedStep, { text: value, sent: value });
  useEffect(() => step({ value }), [value]);
  return [
    state.text,
    (v: string) => {
      step({ typed: v });
      change(v);
    },
  ] as const;
}

export function AtoForm({ node }: { node: RForm }) {
  const { t } = useTranslation();
  return (
    <View>
      <Locked when={node.busy}>
        <GroupedList>
          {node.fields.flatMap((field) =>
            formFieldRows({
              field,
              value: node.values[field.key],
              error: node.errors[field.key],
              set: (v) => node.set(field.key, v),
            }),
          )}
        </GroupedList>
      </Locked>
      <View style={styles.submit}>
        {/* A step that takes something away (`submitTone: "danger"`, "Reject"): a plain button in red, as a danger
            Button node's, never the filled primary. */}
        <Button
          variant={node.submitTone === "danger" ? "secondary" : "primary"}
          danger={node.submitTone === "danger"}
          wide
          label={node.submitLabel ?? t("extensions.screen.save")}
          onPress={node.submit}
          loading={node.busy}
          disabled={node.busy}
        />
      </View>
    </View>
  );
}

export interface FormFieldProps {
  field: RFormField;
  value: unknown;
  error: string | undefined;
  set: (v: unknown) => void;
  /** More under it, before its problem: what a record holds now, beside the value an agent suggests (ADR 0275). */
  note?: ReactNode;
}

/**
 * A field's rows in a form's group: one, or a date and a time as two (each its own line, with the line between them).
 * The form draws its fields with it, and an agent's sheet the values it suggests (ADR 0275).
 */
export function formFieldRows(props: FormFieldProps): ReactNode[] {
  if (props.field.type === "datetime")
    return [
      <MomentDay key={props.field.key} {...props} />,
      <MomentTime key={`${props.field.key}:time`} value={props.value} set={props.set} />,
    ];
  return [<FormField key={props.field.key} {...props} />];
}

/** A required field's label says so, as the web's does. */
const labelOf = (field: RFormField) => (field.required ? `${field.label} *` : field.label);

/** What's wrong with a field, under it in red, said as it appears. */
function Problem({ text }: { text: string }) {
  return (
    <Text variant="footnote" tone="danger" accessibilityLiveRegion="polite">
      {text}
    </Text>
  );
}

const problemBelow = (error: string | undefined, note: ReactNode): { below?: ReactNode } =>
  error || note
    ? {
        below: (
          <>
            {note}
            {error ? <Problem text={error} /> : null}
          </>
        ),
      }
    : {};

function FormField(props: FormFieldProps) {
  const { field, value, error, set, note } = props;
  if (field.type === "boolean")
    return (
      <GroupedRow
        label={field.label}
        labelLines={2}
        toggle={value === true}
        onPress={() => set(value !== true)}
        {...problemBelow(error, note)}
      />
    );
  if (field.options) return <ChoiceField {...props} />;
  if (field.type === "person" || field.type === "agent") return <WhoField {...props} />;
  if (field.type === "date")
    return (
      <DayRow
        label={labelOf(field)}
        title={field.label}
        day={typeof value === "string" && dayOf(value) ? value : null}
        error={error}
        note={note}
        onDay={set}
      />
    );
  return <TextField {...props} />;
}

function ChoiceField({ field, value, error, set, note }: FormFieldProps) {
  const { t } = useTranslation();
  const options = field.options ?? [];
  const key = optionKey(options, value);
  const chosen = options.find((o) => o.key === key);
  const pick = async () => {
    const picked = await pickOne({
      title: field.label,
      options: options.map((o) => ({ key: o.key, label: o.label })),
      value: key,
    });
    if (picked !== null) set(options.find((o) => o.key === picked)?.value ?? null);
  };
  return (
    <GroupedRow
      label={labelOf(field)}
      value={chosen?.label ?? field.placeholder ?? t("extensions.screen.choose")}
      menu
      onPress={() => void pick()}
      {...problemBelow(error, note)}
    />
  );
}

/** A face beside the person or agent a field holds. */
const PICKED_FACE = 20;

function WhoField({ field, value, error, set, note }: FormFieldProps) {
  const { t } = useTranslation();
  const dir = useDirectory();
  const type = field.type === "agent" ? "agent" : "person";
  const id = typeof value === "string" && value ? value : null;
  const name = id
    ? dir.nameOf({ type, id }) || t(type === "agent" ? "channel.unknownAgent" : "channel.unknownPerson")
    : null;
  const pick = async () => {
    const options: PickOption[] =
      type === "agent"
        ? dir.agents.map((a): PickOption => ({ key: a.id, label: a.name, leading: { kind: "agent", agentId: a.id } }))
        : [...dir.memberById.values()].map(
            (m): PickOption => ({
              key: m.userId,
              label: m.name,
              leading: { kind: "person", userId: m.userId },
            }),
          );
    const picked = await pickOne({ title: field.label, options, value: id, search: true });
    if (picked !== null) set(picked);
  };
  return (
    <GroupedRow
      label={labelOf(field)}
      value={name ?? field.placeholder ?? t("extensions.screen.choose")}
      {...(id ? { valueLeading: <Face who={{ type, id }} size={PICKED_FACE} live={false} /> } : {})}
      menu
      onPress={() => void pick()}
      {...problemBelow(error, note)}
    />
  );
}

/** A key no month has: the first step's "Clear date". */
const CLEAR = "-";

/**
 * A day in two steps of the app's own list: its month (this one and the twelve after it), then the day. Undefined when
 * the person goes away from either list; null when they clear it.
 */
async function pickDay(t: TFunction, locale: string, title: string, current: string | null) {
  const months = monthChoices(new Date(), current, locale);
  const month = await pickOne({
    title,
    options: [...(current ? [{ key: CLEAR, label: t("extensions.screen.clearDate") }] : []), ...months],
    value: current ? current.slice(0, 7) : null,
  });
  if (month === null) return undefined;
  if (month === CLEAR) return null;
  const day = await pickOne({
    title: months.find((m) => m.key === month)?.label ?? title,
    options: dayChoicesOf(month, locale),
    value: current,
  });
  return day ?? undefined;
}

function DayRow({
  label,
  title,
  day,
  error,
  note,
  onDay,
}: {
  label: string;
  title: string;
  day: string | null;
  error: string | undefined;
  note?: ReactNode;
  onDay: (day: string | null) => void;
}) {
  const { t, i18n } = useTranslation();
  const date = day ? dayOf(day) : null;
  const pick = async () => {
    const picked = await pickDay(t, i18n.language, title, day);
    if (picked !== undefined) onDay(picked);
  };
  return (
    <GroupedRow
      label={label}
      value={
        date
          ? new Intl.DateTimeFormat(i18n.language, { dateStyle: "medium" }).format(date)
          : t("extensions.screen.chooseDate")
      }
      menu
      onPress={() => void pick()}
      {...problemBelow(error, note)}
    />
  );
}

/** The time a moment gets when only its day is chosen, as the web's. */
const FIRST_TIME = "09:00";

function MomentDay({ field, value, error, set, note }: FormFieldProps) {
  const parts = partsOf(value);
  return (
    <DayRow
      label={labelOf(field)}
      title={field.label}
      day={parts?.day ?? null}
      error={error}
      note={note}
      onDay={(day) => set(day ? momentOf(day, parts?.time ?? FIRST_TIME) : null)}
    />
  );
}

function MomentTime({ value, set }: { value: unknown; set: (v: unknown) => void }) {
  const { t, i18n } = useTranslation();
  const parts = partsOf(value);
  const time = parts?.time ?? FIRST_TIME;
  const clock = new Intl.DateTimeFormat(i18n.language, { hour: "numeric", minute: "2-digit" });
  const said = (hm: string) => {
    const [h, m] = hm.split(":").map(Number);
    return clock.format(new Date(2000, 0, 1, h ?? 0, m ?? 0));
  };
  const pick = async () => {
    const picked = await pickOne({
      title: t("extensions.screen.time"),
      options: timeChoices(time).map((hm) => ({ key: hm, label: said(hm) })),
      value: time,
    });
    if (picked !== null && parts) set(momentOf(parts.day, picked));
  };
  return (
    <GroupedRow
      label={t("extensions.screen.time")}
      value={said(time)}
      menu
      disabled={!parts}
      onPress={() => void pick()}
    />
  );
}

/** The keyboard each kind of text wants; the rest type words. */
const KEYBOARDS: Partial<
  Record<FieldType, Pick<TextInputProps, "keyboardType" | "autoCapitalize" | "autoCorrect" | "inputMode">>
> = {
  email: { keyboardType: "email-address", autoCapitalize: "none", autoCorrect: false },
  url: { keyboardType: "url", autoCapitalize: "none", autoCorrect: false },
  phone: { keyboardType: "phone-pad", autoCorrect: false },
  // A number may be below zero: iOS's pad of digits has no minus, its digits and signs do.
  number: { keyboardType: Platform.OS === "ios" ? "numbers-and-punctuation" : "numeric", autoCorrect: false },
  money: { keyboardType: "decimal-pad", autoCorrect: false },
};

const asText = (v: unknown) => (v === null || v === undefined ? "" : String(v));

function TextField({ field, value, error, set, note }: FormFieldProps) {
  const { colors } = useTheme();
  const words = useFieldText("body");
  const numeric = field.type === "number" || field.type === "money";
  const [text, setText] = useTyped(asText(value), (v) => set(numeric && v.trim() === "" ? null : v));
  return (
    <GroupedField stacked label={labelOf(field)}>
      <TextInput
        value={text}
        onChangeText={setText}
        {...(field.placeholder ? { placeholder: field.placeholder } : {})}
        placeholderTextColor={colors.faint}
        accessibilityLabel={field.label}
        multiline={field.multiline}
        {...KEYBOARDS[field.type]}
        {...(field.multiline ? {} : NEXT_FIELD)}
        style={[words, styles.input, field.multiline ? styles.lines : null, { color: colors.ink }]}
      />
      {note}
      {error ? <Problem text={error} /> : null}
    </GroupedField>
  );
}

const styles = StyleSheet.create({
  // Under its label in a stacked field, on the label's column: the field gives the room around it.
  input: { paddingVertical: 2, paddingHorizontal: 0 },
  // A field of several lines opens with room for a few, as the web's.
  lines: { minHeight: 88, textAlignVertical: "top" },
  submit: { paddingTop: 16 },
});
