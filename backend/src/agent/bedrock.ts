import {
  type BedrockRuntimeClient,
  ConverseCommand,
  type Message,
  type ContentBlock,
  type Tool,
  type ToolConfiguration,
} from "@aws-sdk/client-bedrock-runtime";
import type { DocumentType } from "@smithy/types";
import type {
  ConversationMessage,
  InvokeModel,
  ModelResponse,
  ToolCall,
} from "./orchestrator.js";
import type { ToolDefinition } from "./toolSpec.js";

/**
 * Thin adapter from the orchestrator's normalized model protocol to the Bedrock
 * Converse API. This is the ONLY module that imports the Bedrock SDK; the
 * orchestrator stays provider-agnostic.
 */

/** Map a normalized ConversationMessage to a Converse `Message`. */
function toConverseMessage(message: ConversationMessage): Message {
  const content: ContentBlock[] = [];

  if (message.userText !== undefined) {
    content.push({ text: message.userText });
  }

  for (const call of message.assistantToolCalls ?? []) {
    content.push({
      toolUse: {
        toolUseId: call.toolUseId,
        name: call.name,
        input: call.input as DocumentType,
      },
    });
  }

  for (const result of message.toolResults ?? []) {
    content.push({
      toolResult: {
        toolUseId: result.toolUseId,
        status: result.isError ? "error" : "success",
        content: [{ json: result.content as DocumentType }],
      },
    });
  }

  return { role: message.role, content };
}

/** Map normalized tool definitions to a Converse `toolConfig`. */
function toToolConfig(tools: ToolDefinition[]): ToolConfiguration {
  const converseTools: Tool[] = tools.map((tool) => ({
    toolSpec: {
      name: tool.name,
      description: tool.description,
      inputSchema: { json: tool.inputSchema as DocumentType },
    },
  }));
  return { tools: converseTools };
}

/** Extract normalized ToolCalls from a Converse response's content blocks. */
function extractToolCalls(blocks: ContentBlock[] | undefined): ToolCall[] {
  const calls: ToolCall[] = [];
  for (const block of blocks ?? []) {
    const toolUse = block.toolUse;
    if (
      toolUse !== undefined &&
      toolUse.toolUseId !== undefined &&
      toolUse.name !== undefined
    ) {
      calls.push({
        toolUseId: toolUse.toolUseId,
        name: toolUse.name,
        input: toolUse.input,
      });
    }
  }
  return calls;
}

/**
 * Builds an {@link InvokeModel} bound to a Bedrock client and model id. The
 * caller supplies `modelId` (typically `process.env.MODEL_ID`); it is never
 * hardcoded here.
 */
export function makeBedrockInvokeModel(
  client: BedrockRuntimeClient,
  modelId: string,
): InvokeModel {
  return async (messages, tools): Promise<ModelResponse> => {
    const command = new ConverseCommand({
      modelId,
      messages: messages.map(toConverseMessage),
      toolConfig: toToolConfig(tools),
    });
    const response = await client.send(command);
    const blocks = response.output?.message?.content;
    return { toolCalls: extractToolCalls(blocks) };
  };
}
