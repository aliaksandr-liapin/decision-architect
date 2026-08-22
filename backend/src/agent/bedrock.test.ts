import { describe, it, expect, beforeEach } from "vitest";
import {
  BedrockRuntimeClient,
  ConverseCommand,
} from "@aws-sdk/client-bedrock-runtime";
import { mockClient } from "aws-sdk-client-mock";
import { makeBedrockInvokeModel } from "./bedrock.js";
import { TOOL_DEFINITIONS } from "./toolSpec.js";
import type { ConversationMessage } from "./orchestrator.js";

const bedrockMock = mockClient(BedrockRuntimeClient);

describe("makeBedrockInvokeModel", () => {
  beforeEach(() => {
    bedrockMock.reset();
  });

  it("translates a Converse toolUse block into normalized ToolCalls", async () => {
    bedrockMock.on(ConverseCommand).resolves({
      output: {
        message: {
          role: "assistant",
          content: [
            {
              toolUse: {
                toolUseId: "tool-1",
                name: "scorecard_lookup",
                input: { schoolId: "110635" },
              },
            },
          ],
        },
      },
    });

    const invoke = makeBedrockInvokeModel(
      new BedrockRuntimeClient({}),
      "anthropic.claude-opus-4-8",
    );
    const messages: ConversationMessage[] = [
      { role: "user", userText: "decide" },
    ];

    const result = await invoke(messages, TOOL_DEFINITIONS);

    expect(result.toolCalls).toEqual([
      {
        toolUseId: "tool-1",
        name: "scorecard_lookup",
        input: { schoolId: "110635" },
      },
    ]);
  });

  it("sends the modelId and a toolConfig built from the tool spec", async () => {
    bedrockMock.on(ConverseCommand).resolves({
      output: { message: { role: "assistant", content: [] } },
    });

    const invoke = makeBedrockInvokeModel(
      new BedrockRuntimeClient({}),
      "anthropic.claude-opus-4-8",
    );
    await invoke([{ role: "user", userText: "hi" }], TOOL_DEFINITIONS);

    const calls = bedrockMock.commandCalls(ConverseCommand);
    expect(calls).toHaveLength(1);
    const input = calls[0].args[0].input;
    expect(input.modelId).toBe("anthropic.claude-opus-4-8");
    const toolNames = input.toolConfig?.tools?.map((t) => t.toolSpec?.name);
    expect(toolNames).toEqual(["scorecard_lookup", "submit_decision"]);
    // scorecard_lookup tool carries its JSON Schema under inputSchema.json
    const lookupSpec = input.toolConfig?.tools?.[0].toolSpec;
    expect(lookupSpec?.inputSchema).toHaveProperty("json");
  });

  it("maps tool-call and tool-result turns into Converse content blocks", async () => {
    bedrockMock.on(ConverseCommand).resolves({
      output: { message: { role: "assistant", content: [] } },
    });

    const invoke = makeBedrockInvokeModel(
      new BedrockRuntimeClient({}),
      "anthropic.claude-opus-4-8",
    );
    const messages: ConversationMessage[] = [
      { role: "user", userText: "decide" },
      {
        role: "assistant",
        assistantToolCalls: [
          { toolUseId: "t1", name: "scorecard_lookup", input: { schoolId: "1" } },
        ],
      },
      {
        role: "user",
        toolResults: [
          { toolUseId: "t1", content: { schoolId: "1", fields: {} } },
        ],
      },
    ];
    await invoke(messages, TOOL_DEFINITIONS);

    const sent = bedrockMock.commandCalls(ConverseCommand)[0].args[0].input;
    expect(sent.messages).toHaveLength(3);
    // assistant turn carries a toolUse block
    expect(sent.messages?.[1].content?.[0].toolUse?.toolUseId).toBe("t1");
    // user turn carries a toolResult block
    expect(sent.messages?.[2].content?.[0].toolResult?.toolUseId).toBe("t1");
  });
});
