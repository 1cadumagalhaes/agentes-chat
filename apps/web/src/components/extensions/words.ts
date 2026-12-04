import { errorText } from "@agenteschat/client/lib/errors";
import type { TFunction } from "i18next";

/**
 * Extensions' words (ADR 0275) that need more than a key: a refusal, and a field's problem in the person's language.
 * The package's own texts arrive already translated by the runtime.
 */

/** A refusal about an extension, in the person's words (its limits in their units: `errorText`). */
export const extensionErrorText = (t: TFunction, error: unknown, locale: string): string => errorText(t, error, locale);

/** A field's problem in the person's language: the same words as the phone's (`@agenteschat/client/lib/extensions`). */
export { fieldProblemText } from "@agenteschat/client/lib/extensions";
