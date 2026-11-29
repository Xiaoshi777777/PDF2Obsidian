import type {
  GenerateTextInput,
  TextGenerationClient,
  TextGenerationClientConfig
} from '../types.js';

interface ChatCompletionResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class OpenAICompatibleClient implements TextGenerationClient {
  constructor(private readonly config: TextGenerationClientConfig) {}

  async generateText(input: GenerateTextInput): Promise<string> {
    const apiKey = this.resolveApiKey();
    if (!apiKey) {
      throw new Error('缺少 AI 服务 API Key，请配置 translation.apiKeyEnv 或 translation.apiKey。');
    }

    const url = `${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`;
    let response: Response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`
        },
        body: JSON.stringify({
          model: this.config.model,
          messages: [
            { role: 'system', content: input.systemPrompt },
            { role: 'user', content: input.userPrompt }
          ],
          stream: false
        }),
        // 大模型翻译长分块可能耗时数分钟，但必须设置上限，避免连接挂起后任务永久卡住。
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
      });
    } catch (error) {
      const timedOut = error instanceof Error && error.name === 'TimeoutError';
      throw new Error(timedOut
        ? `OpenAI 兼容服务请求超时（${REQUEST_TIMEOUT_MS / 60_000} 分钟）：${url}（model=${this.config.model}）`
        : `OpenAI 兼容服务请求失败：${error instanceof Error ? error.message : String(error)}（url=${url}，model=${this.config.model}）`);
    }

    const payload = await parseResponse(response);
    if (!response.ok) {
      const detail = payload.error?.message ?? `HTTP ${response.status}`;
      throw new Error(`OpenAI 兼容服务请求失败：${detail}（url=${url}，model=${this.config.model}）`);
    }

    const content = payload.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error(payload.error?.message ?? 'OpenAI 兼容服务返回了空内容');
    }

    return content;
  }

  private resolveApiKey(): string | undefined {
    if (this.config.apiKey) return this.config.apiKey;
    if (this.config.apiKeyEnv) return process.env[this.config.apiKeyEnv];
    return undefined;
  }
}

/** 单次生成请求的最长等待时间：超过即视为失败（触发重试/备用切换）。 */
const REQUEST_TIMEOUT_MS = 10 * 60 * 1000;

async function parseResponse(response: Response): Promise<ChatCompletionResponse> {
  const body = await response.text();
  if (!body) return {};

  try {
    return JSON.parse(body) as ChatCompletionResponse;
  } catch {
    throw new Error(`OpenAI 兼容服务返回了非 JSON 响应：HTTP ${response.status} ${body.slice(0, 500)}`);
  }
}
