import type { GenerateTextInput, TextGenerationClient, TextGenerationClientConfig } from './types.js';
import { createTextGenerationClient } from './create-text-generation-client.js';

/**
 * 带备用切换的文本生成客户端：
 * 主服务调用失败时自动切换到备用服务，避免单点故障中断流水线。
 */
export class FallbackTextGenerationClient implements TextGenerationClient {
  constructor(
    private readonly primary: TextGenerationClient,
    private readonly fallback: TextGenerationClient | undefined
  ) {}

  async generateText(input: GenerateTextInput): Promise<string> {
    if (!this.fallback) {
      return this.primary.generateText(input);
    }

    try {
      return await this.primary.generateText(input);
    } catch (primaryError) {
      const primaryMessage = primaryError instanceof Error ? primaryError.message : String(primaryError);
      console.warn(`[AI Fallback] 主服务调用失败，切换到备用服务：${primaryMessage}`);
      try {
        return await this.fallback.generateText(input);
      } catch (fallbackError) {
        const fallbackMessage = fallbackError instanceof Error ? fallbackError.message : String(fallbackError);
        throw new Error(`主服务失败（${primaryMessage}）；备用服务也失败（${fallbackMessage}）`);
      }
    }
  }
}

/**
 * 创建带备用切换的客户端。fallbackConfig 为空时不启用备用逻辑。
 */
export function createTextGenerationClientWithFallback(
  primaryConfig: TextGenerationClientConfig,
  fallbackConfig: TextGenerationClientConfig | undefined
): TextGenerationClient {
  const primary = createTextGenerationClient(primaryConfig);
  const fallback = fallbackConfig ? createTextGenerationClient(fallbackConfig) : undefined;
  return new FallbackTextGenerationClient(primary, fallback);
}
