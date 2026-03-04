import type { AssembledToolCall, TokenUsage } from "./glm-stream";

type MiniMaxChunk = {
  choices?: Array<{
    delta?: {
      content?: string;
      tool_calls?: Array<{
        index?: number;
        id?: string;
        type?: string;
        function?: {
          name?: string;
          arguments?: string;
        };
      }>;
    };
    finish_reason?: string | null;
  }>;
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
};

export type MiniMaxAssembledState = {
  reasoningContent: string;
  content: string;
  toolCalls: AssembledToolCall[];
  finishReason?: string | null;
  usage?: TokenUsage;
};

/**
 * MiniMax 流式响应处理器
 *
 * MiniMax 的特殊之处：思考内容（<think...</think）和回复内容都在 content 字段中
 * 需要解析并分离这两种内容
 */
export class MiniMaxStreamAssembler {
  private rawContent = "";
  private toolCalls = new Map<number, AssembledToolCall>();
  private finishReason: string | null | undefined = undefined;
  private usage?: TokenUsage;

  push(chunk: MiniMaxChunk): MiniMaxAssembledState {
    const choice = chunk.choices?.[0];
    const delta = choice?.delta;

    // 累积原始内容
    if (delta?.content) {
      this.rawContent += delta.content;
    }

    // 处理工具调用
    for (const call of delta?.tool_calls ?? []) {
      const index = call.index ?? 0;
      const existing =
        this.toolCalls.get(index) ??
        ({
          index,
          argumentsText: "",
        } satisfies AssembledToolCall);

      if (call.id) existing.id = call.id;
      if (call.function?.name) existing.name = call.function.name;
      if (typeof call.function?.arguments === "string") {
        existing.argumentsText += call.function.arguments;
      }

      this.toolCalls.set(index, existing);
    }

    if (typeof choice?.finish_reason !== "undefined") {
      this.finishReason = choice.finish_reason;
    }

    if (chunk.usage) {
      this.usage = {
        promptTokens: chunk.usage.prompt_tokens ?? 0,
        completionTokens: chunk.usage.completion_tokens ?? 0,
        totalTokens: chunk.usage.total_tokens ?? 0,
      };
    }

    return this.snapshot();
  }

  snapshot(): MiniMaxAssembledState {
    // 解析 <think...</think 标记，分离思考内容和实际回复
    const { reasoningContent, content } = this.parseThinkTags(this.rawContent);

    return {
      reasoningContent,
      content,
      toolCalls: [...this.toolCalls.values()].sort((a, b) => a.index - b.index),
      finishReason: this.finishReason,
      usage: this.usage,
    };
  }

  /**
   * 解析 <think...</think 标记
   * MiniMax 将思考内容放在 <think</think 标签中
   */
  private parseThinkTags(raw: string): { reasoningContent: string; content: string } {
    // 匹配 <think...</think 标签
    const thinkRegex = /<think[\s\S]*?<\/think>/g;
    const matches = raw.match(thinkRegex) || [];

    // 提取思考内容（去除标签）
    const reasoningContent = matches
      .map(m => m.replace(/<\/?think>/g, '').trim())
      .filter(m => m.length > 0)
      .join('\n');

    // 移除思考标签，得到实际内容
    const content = raw.replace(thinkRegex, '').trim();

    return { reasoningContent, content };
  }
}
