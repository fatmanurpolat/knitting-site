import { LocalizedText } from '../../model/Product';
import { TranslationTarget } from '../out/TextTranslator';

/** Driving (inbound) port: the dashboard's "Türkçeden çevir" button. */
export interface ProductTranslation {
  /** A translation service is configured. */
  available(): boolean;
  /** EN and DE versions of a Turkish name/description. Throws ValidationError or TranslationError. */
  translateFromTurkish(source: LocalizedText): Promise<Record<TranslationTarget, LocalizedText>>;
}
