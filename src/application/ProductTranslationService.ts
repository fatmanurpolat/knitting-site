import { LocalizedText } from '../domain/model/Product';
import { ProductTranslation } from '../domain/ports/in/ProductTranslation';
import { TextTranslator, TranslationError, TranslationTarget } from '../domain/ports/out/TextTranslator';
import { ValidationError } from './AdminService';

const MAX_NAME_LENGTH = 200;
const MAX_DESCRIPTION_LENGTH = 5000;
const TARGETS: readonly TranslationTarget[] = ['en', 'de'];

/** Implements {@link ProductTranslation} over an optional {@link TextTranslator}. */
export class ProductTranslationService implements ProductTranslation {
  constructor(private readonly translator: TextTranslator | null) {}

  available(): boolean {
    return this.translator !== null;
  }

  async translateFromTurkish(source: LocalizedText): Promise<Record<TranslationTarget, LocalizedText>> {
    if (!this.translator) {
      throw new TranslationError('unavailable', 'Çeviri servisi ayarlanmamış.');
    }
    const name = source.name.trim();
    const description = source.description.trim();
    if (!name) throw new ValidationError('Önce Türkçe ismi yazın.');
    if (name.length > MAX_NAME_LENGTH) throw new ValidationError(`İsim en fazla ${MAX_NAME_LENGTH} karakter olabilir.`);
    if (description.length > MAX_DESCRIPTION_LENGTH) {
      throw new ValidationError(`Açıklama en fazla ${MAX_DESCRIPTION_LENGTH} karakter olabilir.`);
    }
    const result = await this.translator.translate({ name, description }, TARGETS);
    // A blank Turkish description must stay blank in every language.
    for (const target of TARGETS) {
      result[target] = {
        name: result[target].name.trim(),
        description: description ? result[target].description.trim() : '',
      };
      if (!result[target].name) {
        throw new TranslationError('unavailable', 'Çeviri boş döndü. Yeniden deneyin.');
      }
    }
    return result;
  }
}
