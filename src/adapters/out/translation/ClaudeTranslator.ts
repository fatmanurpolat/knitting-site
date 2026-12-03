import Anthropic from '@anthropic-ai/sdk';
import { LocalizedText } from '../../../domain/model/Product';
import { TextTranslator, TranslationError, TranslationTarget } from '../../../domain/ports/out/TextTranslator';

const MODEL = 'claude-opus-5-5';

const LANGUAGE_NAMES: Record<TranslationTarget, string> = { en: 'English (US)', de: 'German' };

const SYSTEM_PROMPT = `You translate product texts for Örgülog, a small shop that sells handmade crochet toys (amigurumi) and crochet bags. The texts are in Turkish.

Write the way the shop's own English and German pages are written: warm, simple and natural for shoppers, not a word-for-word copy. Keep proper names (the toy's own name) as they are and translate the rest of the product name, for example:
- "Maymun Momo" -> English "Momo the Monkey", German "Momo der Affe"
- "Çiçekli İnek Yonca" -> English "Yonca the Flower Cow", German "Yonca die Blumenkuh"
Use "crocheted" in English and "gehäkelt" in German for "örülmüş/örgü". Address German readers with "Sie" if you address them at all. Do not add facts that the Turkish text does not give. If the Turkish description is empty, return an empty description.`;

/**
 * {@link TextTranslator} over the Claude API: one request returns every target
 * language as JSON (structured outputs).
 */
export class ClaudeTranslator implements TextTranslator {
  readonly name = 'claude';
  private readonly client: Anthropic;

  constructor(apiKey: string) {
    // The key comes from the app's config, never from a developer's local
    // sign-in. ANTHROPIC_BASE_URL, if set, is still honoured (used in tests).
    this.client = new Anthropic({ apiKey, timeout: 45_000, maxRetries: 1 });
  }

  async translate(
    source: LocalizedText,
    targets: readonly TranslationTarget[],
  ): Promise<Record<TranslationTarget, LocalizedText>> {
    const text = { type: 'object', properties: { name: { type: 'string' }, description: { type: 'string' } }, required: ['name', 'description'], additionalProperties: false };
    const schema = {
      type: 'object',
      properties: Object.fromEntries(targets.map((t) => [t, text])),
      required: [...targets],
      additionalProperties: false,
    };
    const request =
      `Translate this product into ${targets.map((t) => `${LANGUAGE_NAMES[t]} (key "${t}")`).join(' and ')}.\n\n` +
      `<name>${source.name}</name>\n<description>${source.description}</description>`;

    let response: Anthropic.Beta.BetaMessage;
    try {
      response = await this.client.beta.messages.create({
        model: MODEL,
        max_tokens: 16000,
        // If a safety classifier declines, the API retries on its recommended fallback model.
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort: 'low', format: { type: 'json_schema', schema } },
        system: SYSTEM_PROMPT,
        messages: [{ role: 'user', content: request }],
      });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) {
        throw new TranslationError('auth', 'Claude API anahtarı geçersiz (ANTHROPIC_API_KEY).');
      }
      if (err instanceof Anthropic.RateLimitError) {
        throw new TranslationError('quota', 'Claude API sınırına ulaşıldı. Biraz sonra yeniden deneyin.');
      }
      if (err instanceof Anthropic.APIConnectionError) {
        throw new TranslationError('unavailable', 'Claude API’ye ulaşılamadı. Bağlantıyı kontrol edip yeniden deneyin.');
      }
      if (err instanceof Anthropic.APIError) {
        throw new TranslationError('unavailable', `Claude API şu an yanıt vermiyor (HTTP ${err.status ?? '?'}).`);
      }
      throw err;
    }

    if (response.stop_reason === 'refusal') {
      throw new TranslationError('refused', 'Bu metin otomatik çevrilemedi. Çeviriyi elle yazın.');
    }
    const block = response.content.find((b): b is Anthropic.Beta.BetaTextBlock => b.type === 'text');
    let parsed: unknown;
    try {
      parsed = JSON.parse(block?.text ?? '');
    } catch {
      throw new TranslationError('unavailable', 'Claude API’den beklenmeyen bir yanıt geldi. Yeniden deneyin.');
    }
    const out = {} as Record<TranslationTarget, LocalizedText>;
    for (const target of targets) {
      const entry = (parsed as Record<string, { name?: unknown; description?: unknown }> | null)?.[target];
      if (!entry || typeof entry.name !== 'string' || typeof entry.description !== 'string') {
        throw new TranslationError('unavailable', 'Claude API’den eksik bir çeviri geldi. Yeniden deneyin.');
      }
      out[target] = { name: entry.name, description: entry.description };
    }
    return out;
  }
}
