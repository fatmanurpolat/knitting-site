import { LocalizedText } from '../../model/Product';

/** The languages product texts are translated into (from Turkish). */
export type TranslationTarget = 'en' | 'de';

/** Why a translation failed, so the dashboard can say what to do. */
export type TranslationFailure = 'auth' | 'quota' | 'unavailable' | 'refused';

export class TranslationError extends Error {
  constructor(
    readonly reason: TranslationFailure,
    message: string,
  ) {
    super(message);
    this.name = 'TranslationError';
  }
}

/**
 * Driven (outbound) port: a machine-translation service. Translates a
 * product's Turkish name and description. An empty description stays empty.
 * Throws a {@link TranslationError}.
 */
export interface TextTranslator {
  /** Short name of the service, for logs ("deepl", "claude"). */
  readonly name: string;
  translate(source: LocalizedText, targets: readonly TranslationTarget[]): Promise<Record<TranslationTarget, LocalizedText>>;
}
