import type { FieldProblem } from "@agenteschat/ato";
import { errorText } from "@agenteschat/client/lib/errors";
import type { TFunction } from "i18next";

/**
 * Extensions' words (ADR 0275) that need more than a key: a refusal, and a field's problem in the person's language.
 * The package's own texts arrive already translated by the runtime.
 */

/** A refusal about an extension, in the person's words (its limits in their units: `errorText`). */
export const extensionErrorText = (t: TFunction, error: unknown, locale: string): string => errorText(t, error, locale);

const FIELD_CODES = [
  "required",
  "expected_text",
  "too_long",
  "too_short",
  "expected_number",
  "too_small",
  "too_big",
  "expected_boolean",
  "expected_date",
  "expected_datetime",
  "expected_choice",
  "expected_id",
  "expected_email",
  "expected_url",
  "expected_phone",
] as const;
type FieldCode = (typeof FIELD_CODES)[number];

const isFieldCode = (code: string): code is FieldCode => (FIELD_CODES as readonly string[]).includes(code);

/**
 * A field's problem (`ato.<code>`, from the runtime or the server) in the person's language. A limit's number is the
 * one the problem's English names ("longer than 120 characters"); a code this build doesn't know keeps that English.
 */
export function fieldProblemText(t: TFunction, problem: FieldProblem): string {
  const code = problem.code.startsWith("ato.") ? problem.code.slice(4) : problem.code;
  if (!isFieldCode(code)) return problem.message;
  const n = /-?\d+(?:\.\d+)?/.exec(problem.message)?.[0] ?? "";
  return t(`extensions.field.${code}`, { n });
}
