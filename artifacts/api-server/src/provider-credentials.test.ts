import assert from "node:assert/strict";
import {
  createServer,
  request as httpRequest,
  type IncomingMessage,
  type Server,
} from "node:http";
import test from "node:test";
import type { CredentialRepository } from "./provider-credentials/service";
import { ProviderCredentialService, sessionCrypto } from "./provider-credentials/service";
import { createProviderCredentialRouter } from "./routes/provider-credentials";
import { createApp } from "./app";

function request(
  server: Server,
  method: string,
  path: string,
  owner: string,
  body?: unknown,
): Promise<{ status: number; text: string }> {
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("server not listening");
  return new Promise((resolve, reject) => {
    const request = httpRequest(
      {
        host: "127.0.0.1",
        port: address.port,
        path,
        method,
        headers: {
          "X-Draftline-Client-Id": owner,
          "Content-Type": "application/json",
        },
      },
      (response: IncomingMessage) => {
        let text = "";
        response.setEncoding("utf8");
        response.on("data", (chunk) => {
          text += chunk;
        });
        response.on("end", () =>
          resolve({ status: response.statusCode ?? 0, text }),
        );
      },
    );
    request.on("error", reject);
    if (body !== undefined) request.write(JSON.stringify(body));
    request.end();
  });
}

async function withCredentialServer(
  callback: (server: Server) => Promise<void>,
): Promise<void> {
  const records = new Map<string, Parameters<CredentialRepository["create"]>[0]>();
  const repository: CredentialRepository = {
    async list(ownerId) {
      return [...records.values()]
        .filter((record) => record.ownerId === ownerId)
        .map((record) =>
          Object.assign({ ...record }, { metadata: { label: record.label } }),
        ) as never;
    },
    async create(value) {
      records.set(value.id, value);
    },
    async update(ownerId, id, value) {
      const current = records.get(id);
      if (!current || current.ownerId !== ownerId) return undefined;
      const next = { ...current, ...value };
      records.set(id, next);
      return next;
    },
    async delete(ownerId, id) {
      const current = records.get(id);
      if (!current || current.ownerId !== ownerId) return false;
      records.delete(id);
      return true;
    },
    async get(ownerId, id) {
      const current = records.get(id);
      return current?.ownerId === ownerId ? current : undefined;
    },
  };
  const app = createApp(
    createProviderCredentialRouter(
      new ProviderCredentialService(
        repository,
        sessionCrypto("test-session-secret-that-is-long-enough"),
      ),
    ),
  );
  const server = createServer(app);
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    await callback(server);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

test("provider credential CRUD keeps keys out of metadata and enforces owner scope", async () => {
  await withCredentialServer(async (server) => {
    const owner = "client-owner-123456";
    const otherOwner = "client-other-123456";
    const created = await request(server, "POST", "/api/", owner, {
      provider: "openai",
      apiKey: "private-provider-key",
      options: { model: "gpt-4.1" },
      label: "Work",
    });
    assert.equal(created.status, 201);
    assert.doesNotMatch(created.text, /private-provider-key/);
    const metadata = JSON.parse(created.text) as { id: string };

    const listed = await request(server, "GET", "/api/", owner);
    assert.equal(listed.status, 200);
    assert.doesNotMatch(listed.text, /private-provider-key/);
    assert.doesNotMatch(listed.text, /"metadata"/);
    assert.match(listed.text, /gpt-4\.1/);

    const isolated = await request(server, "GET", "/api/", otherOwner);
    assert.equal(isolated.text, "[]");

    const revealed = await request(server, "POST", `/api/${metadata.id}/reveal`, owner, {});
    assert.deepEqual(JSON.parse(revealed.text), { apiKey: "private-provider-key" });

    const rotated = await request(server, "PATCH", `/api/${metadata.id}`, owner, {
      apiKey: "rotated-provider-key",
    });
    assert.equal(rotated.status, 200);
    assert.doesNotMatch(rotated.text, /rotated-provider-key/);

    const rotatedReveal = await request(server, "POST", `/api/${metadata.id}/reveal`, owner, {});
    assert.deepEqual(JSON.parse(rotatedReveal.text), { apiKey: "rotated-provider-key" });

    const deleted = await request(server, "DELETE", `/api/${metadata.id}`, owner);
    assert.equal(deleted.status, 204);
    const afterDelete = await request(server, "POST", `/api/${metadata.id}/reveal`, owner, {});
    assert.equal(afterDelete.status, 404);
  });
});

test("provider credential validation errors never echo submitted keys", async () => {
  await withCredentialServer(async (server) => {
    const response = await request(server, "POST", "/api/", "bad", {
      provider: "openai",
      apiKey: "must-never-be-echoed",
    });
    assert.equal(response.status, 400);
    assert.doesNotMatch(response.text, /must-never-be-echoed/);
  });
});