import { LocalizedText } from '../../../domain/model/Product';
import { TextTranslator, TranslationError, TranslationTarget } from '../../../domain/ports/out/TextTranslator';

const TARGET_CODES: Record<TranslationTarget, string> = { en: 'EN-US', de: 'DE' };
const TIMEOUT_MS = 20_000;

/**
 * {@link TextTranslator} over the DeepL API (POST /v2/translate). A key that
 * ends in ":fx" is a DeepL API Free key and uses the free endpoint.
 */
export class DeepLTranslator implements TextTranslator {
  readonly name = 'deepl';
  private readonly endpoint: string;

  constructor(private readonly apiKey: string) {
    this.endpoint = apiKey.endsWith(':fx')
      ? 'https://api-free.deepl.com/v2/translate'
      : 'https://api.deepl.com/v2/translate';
  }

  async translate(
    source: LocalizedText,
    targets: readonly TranslationTarget[],
  ): Promise<Record<TranslationTarget, LocalizedText>> {
    const texts = source.description ? [source.name, source.description] : [source.name];
    const out = {} as Record<TranslationTarget, LocalizedText>;
    for (const target of targets) {
      const [name = '', description = ''] = await this.request(texts, TARGET_CODES[target]);
      out[target] = { name, description };
    }
    return out;
  }

  private async request(text: string[], targetLang: string): Promise<string[]> {
    let res: Response;
    try {
      res = await fetch(this.endpoint, {
        method: 'POST',
        headers: { Authorization: `DeepL-Auth-Key ${this.apiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          text,
          source_lang: 'TR',
          target_lang: targetLang,
          formality: 'prefer_more', // the site addresses German visitors with "Sie"
          context: 'Product name and description for a small shop selling handmade crochet toys (amigurumi) and crochet bags.',
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch {
      throw new TranslationError('unavailable', 'DeepL’e ulaşılamadı. Bağlantıyı kontrol edip yeniden deneyin.');
    }
    if (res.status === 403 || res.status === 401) {
      throw new TranslationError('auth', 'DeepL anahtarı geçersiz (DEEPL_API_KEY).');
    }
    if (res.status === 456) {
      throw new TranslationError('quota', 'DeepL’in aylık çeviri hakkı doldu.');
    }
    if (!res.ok) {
      throw new TranslationError('unavailable', `DeepL şu an yanıt vermiyor (HTTP ${res.status}). Biraz sonra yeniden deneyin.`);
    }
    const body = (await res.json().catch(() => null)) as { translations?: { text?: unknown }[] } | null;
    const translations = body?.translations;
    if (!Array.isArray(translations) || translations.length !== text.length) {
      throw new TranslationError('unavailable', 'DeepL’den beklenmeyen bir yanıt geldi.');
    }
    return translations.map((t) => (typeof t.text === 'string' ? t.text : ''));
  }
}
