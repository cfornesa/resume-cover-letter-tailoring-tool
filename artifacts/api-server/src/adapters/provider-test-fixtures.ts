import type { ConfiguredProvider } from "./index";

export type ProviderTestResponse =
  | { kind: "content"; content: string }
  | { kind: "refusal"; text: string };

export type ProviderResponseFixture = {
  content: (content: string) => unknown;
  refusal: (text: string) => unknown;
};

/**
 * Keep the provider-specific response envelopes in one matrix. Both the
 * direct adapter tests and the API boundary tests use these builders so a
 * transport envelope change cannot leave one suite exercising a different
 * parser boundary.
 */
export const PROVIDER_RESPONSE_FIXTURES = {
  openai: {
    content: (content: string) => ({
      choices: [{ message: { role: "assistant", content } }],
    }),
    refusal: (text: string) => ({
      choices: [{ message: { refusal: text, content: null } }],
    }),
  },
  anthropic: {
    content: (content: string) => ({
      content: [{ type: "text", text: content }],
      stop_reason: "end_turn",
    }),
    refusal: (text: string) => ({
      content: [{ type: "refusal", text }],
      stop_reason: "refusal",
    }),
  },
  gemini: {
    content: (content: string) => ({
      candidates: [
        {
          content: { parts: [{ text: content }] },
          finishReason: "STOP",
        },
      ],
    }),
    refusal: (_text: string) => ({
      promptFeedback: { blockReason: "SAFETY" },
    }),
  },
  mistral: {
    content: (content: string) => ({
      choices: [{ message: { role: "assistant", content } }],
    }),
    refusal: (text: string) => ({
      choices: [{ message: { refusal: text, content: "" } }],
    }),
  },
  "opencode-go": {
    content: (content: string) => ({
      choices: [{ message: { role: "assistant", content } }],
    }),
    refusal: (text: string) => ({
      choices: [{ message: { refusal: text, content: "" } }],
    }),
  },
} satisfies Record<ConfiguredProvider, ProviderResponseFixture>;

export function providerResponseBody(
  provider: ConfiguredProvider,
  response: ProviderTestResponse,
): unknown {
  const fixture = PROVIDER_RESPONSE_FIXTURES[provider];
  return response.kind === "content"
    ? fixture.content(response.content)
    : fixture.refusal(response.text);
}

export function providerErrorResponseBody(
  code: string,
  message?: string,
): { error: { code: string; message?: string } } {
  return message === undefined
    ? { error: { code } }
    : { error: { code, message } };
}