import {
  ProviderCredentialMetadataSchema,
  ProviderSchema,
  type Provider,
} from "@workspace/api-zod";
import {
  providerSettingsStore,
  type RemoteProviderProfile,
} from "./provider-settings";

const CLIENT_ID_STORAGE_KEY = "draftline-provider-client-id";

type CredentialOptions = {
  baseUrl?: string;
  model?: string;
  organization?: string;
};

export type ProviderCredentialMetadata = {
  id: string;
  provider: Provider;
  options: CredentialOptions;
  label?: string;
  createdAt: string;
  updatedAt: string;
};

export class ProviderCredentialApiError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "ProviderCredentialApiError";
    this.code = code;
  }
}

function createClientId(): string {
  if (typeof globalThis.crypto?.randomUUID === "function") {
    return globalThis.crypto.randomUUID();
  }
  return `client-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function clientId(): string {
  if (typeof window === "undefined") return createClientId();
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_STORAGE_KEY);
    if (existing && /^[A-Za-z0-9][A-Za-z0-9._:-]{15,127}$/.test(existing)) {
      return existing;
    }
    const generated = createClientId();
    window.localStorage.setItem(CLIENT_ID_STORAGE_KEY, generated);
    return generated;
  } catch {
    return createClientId();
  }
}

function safeErrorMessage(body: unknown): {
  code: string;
  message: string;
} {
  if (typeof body !== "object" || body === null) {
    return {
      code: "credential_error",
      message: "The provider credential could not be saved.",
    };
  }
  const error = (body as { error?: unknown }).error;
  if (typeof error !== "object" || error === null) {
    return {
      code: "credential_error",
      message: "The provider credential could not be saved.",
    };
  }
  const code =
    typeof (error as { code?: unknown }).code === "string"
      ? (error as { code: string }).code
      : "credential_error";
  const message =
    typeof (error as { message?: unknown }).message === "string"
      ? (error as { message: string }).message
      : "The provider credential could not be saved.";
  return { code, message };
}

async function request<T>(
  path: string,
  init: RequestInit = {},
  parse: (body: unknown) => T,
): Promise<T> {
  const response = await fetch(`/api/provider-credentials${path}`, {
    ...init,
    headers: {
      Accept: "application/json",
      "Content-Type": "application/json",
      "X-Draftline-Client-Id": clientId(),
      ...(init.headers ?? {}),
    },
  });
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    body = undefined;
  }
  if (!response.ok) {
    const safe = safeErrorMessage(body);
    throw new ProviderCredentialApiError(safe.code, safe.message);
  }
  return parse(body);
}

function publicOptions(value: unknown): CredentialOptions {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return {};
  }
  const options = value as Record<string, unknown>;
  return {
    ...(typeof options.baseUrl === "string" ? { baseUrl: options.baseUrl } : {}),
    ...(typeof options.model === "string" ? { model: options.model } : {}),
    ...(typeof options.organization === "string"
      ? { organization: options.organization }
      : {}),
  };
}

export function parseProviderCredentialMetadata(
  body: unknown,
): ProviderCredentialMetadata {
  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return ProviderCredentialMetadataSchema.parse(body);
  }
  const value = body as Record<string, unknown>;
  return ProviderCredentialMetadataSchema.parse({
    id: value.id,
    provider: value.provider,
    options: publicOptions(value.options),
    ...(typeof value.label === "string" ? { label: value.label } : {}),
    createdAt: value.createdAt,
    updatedAt: value.updatedAt,
  });
}

export function parseProviderCredentialList(
  body: unknown,
): ProviderCredentialMetadata[] {
  if (!Array.isArray(body)) {
    return ProviderCredentialMetadataSchema.array().parse(body);
  }
  return body.map(parseProviderCredentialMetadata);
}

function toRemoteProfile(
  credential: ProviderCredentialMetadata,
): RemoteProviderProfile {
  return {
    id: credential.id,
    name:
      credential.label ||
      `${credential.provider[0].toUpperCase()}${credential.provider.slice(1)} profile`,
    provider: credential.provider,
    ...(credential.options.baseUrl
      ? { baseUrl: credential.options.baseUrl }
      : {}),
    ...(credential.options.model ? { model: credential.options.model } : {}),
    ...(credential.options.organization
      ? { organization: credential.options.organization }
      : {}),
    // The metadata response proves that a credential exists, but the
    // plaintext has not been restored to this tab until reveal succeeds.
    hasApiKey: false,
  };
}

export const providerCredentials = {
  async list(): Promise<ProviderCredentialMetadata[]> {
    return request("", { method: "GET" }, parseProviderCredentialList);
  },

  async create(input: {
    provider: Provider;
    apiKey: string;
    label?: string;
    options?: CredentialOptions;
  }): Promise<ProviderCredentialMetadata> {
    const metadata = await request(
      "",
      {
        method: "POST",
        body: JSON.stringify({
          provider: ProviderSchema.parse(input.provider),
          apiKey: input.apiKey,
          options: input.options ?? {},
          ...(input.label ? { label: input.label } : {}),
        }),
      },
      parseProviderCredentialMetadata,
    );
    return metadata;
  },

  async update(
    id: string,
    input: {
      provider: Provider;
      apiKey?: string;
      label?: string;
      options?: CredentialOptions;
    },
  ): Promise<ProviderCredentialMetadata> {
    return request(
      `/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        body: JSON.stringify({
          ...(input.apiKey ? { apiKey: input.apiKey } : {}),
          ...(input.label ? { label: input.label } : {}),
          ...(input.options ? { options: input.options } : {}),
        }),
      },
      parseProviderCredentialMetadata,
    );
  },

  async remove(id: string): Promise<void> {
    await request(`/${encodeURIComponent(id)}`, { method: "DELETE" }, () => {
      return undefined;
    });
  },

  async reveal(id: string): Promise<string> {
    return request(
      `/${encodeURIComponent(id)}/reveal`,
      { method: "POST", body: "{}" },
      (body) => {
        if (
          typeof body !== "object" ||
          body === null ||
          typeof (body as { apiKey?: unknown }).apiKey !== "string" ||
          !(body as { apiKey: string }).apiKey
        ) {
          throw new ProviderCredentialApiError(
            "credential_error",
            "The saved provider credential could not be restored.",
          );
        }
        return (body as { apiKey: string }).apiKey;
      },
    );
  },

  toRemoteProfile,
};