import type { AiProviderName, AppConfig } from '../config.js';

export interface LlmRequest {
  system: string;
  prompt: string;
  maxTokens?: number;
  temperature?: number;
}

export interface LlmResponse {
  text: string;
  provider: Exclude<AiProviderName, 'auto' | 'none'>;
  model: string;
}

export class LlmClient {
  private readonly provider: Exclude<AiProviderName, 'auto'>;

  constructor(private config: AppConfig) {
    this.provider = this.resolveProvider(config);
  }

  private resolveProvider(config: AppConfig): Exclude<AiProviderName, 'auto'> {
    if (config.aiProvider === 'none') return 'none';
    if (config.aiProvider === 'gemini') return config.geminiApiKey ? 'gemini' : 'none';
    if (config.aiProvider === 'groq') return config.groqApiKey ? 'groq' : 'none';
    if (config.aiProvider === 'openrouter') return config.openRouterApiKey ? 'openrouter' : 'none';
    // auto
    if (config.geminiApiKey) return 'gemini';
    if (config.groqApiKey) return 'groq';
    if (config.openRouterApiKey) return 'openrouter';
    return 'none';
  }

  get activeProvider(): Exclude<AiProviderName, 'auto'> {
    return this.provider;
  }

  get isEnabled(): boolean {
    return this.provider !== 'none';
  }

  async generate(req: LlmRequest): Promise<LlmResponse | null> {
    if (this.provider === 'none') return null;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.config.aiTimeoutMs);

    try {
      if (this.provider === 'gemini') {
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
          this.config.geminiModel
        )}:generateContent?key=${encodeURIComponent(this.config.geminiApiKey)}`;
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: controller.signal,
          body: JSON.stringify({
            systemInstruction: { parts: [{ text: req.system }] },
            contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
            generationConfig: {
              temperature: req.temperature ?? 0.2,
              maxOutputTokens: req.maxTokens ?? 180,
            },
          }),
        });
        if (!res.ok) return null;
        const data = (await res.json()) as {
          candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
        };
        const text = data.candidates?.[0]?.content?.parts?.[0]?.text?.trim();
        if (!text) return null;
        return { text, provider: 'gemini', model: this.config.geminiModel };
      }

      const isGroq = this.provider === 'groq';
      const url = isGroq
        ? 'https://api.groq.com/openai/v1/chat/completions'
        : 'https://openrouter.ai/api/v1/chat/completions';
      const apiKey = isGroq ? this.config.groqApiKey : this.config.openRouterApiKey;
      const model = isGroq ? this.config.groqModel : this.config.openRouterModel;

      const res = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
          ...(isGroq ? {} : { 'HTTP-Referer': 'https://krikbuzz.live', 'X-Title': 'Krikbuzz Live' }),
        },
        signal: controller.signal,
        body: JSON.stringify({
          model,
          temperature: req.temperature ?? 0.2,
          max_tokens: req.maxTokens ?? 180,
          messages: [
            { role: 'system', content: req.system },
            { role: 'user', content: req.prompt },
          ],
        }),
      });
      if (!res.ok) return null;
      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const text = data.choices?.[0]?.message?.content?.trim();
      if (!text) return null;
      return { text, provider: this.provider, model };
    } catch {
      return null;
    } finally {
      clearTimeout(timer);
    }
  }
}
