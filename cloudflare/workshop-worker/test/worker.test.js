import assert from "node:assert/strict";
import test from "node:test";
import workshopWorker from "../src/index.js";

class MemoryBucket {
  constructor() {
    this.objects = new Map();
  }

  async put(key, value, options = {}) {
    const bytes = typeof value === "string"
      ? new TextEncoder().encode(value)
      : new Uint8Array(await new Response(value).arrayBuffer());
    this.objects.set(key, { bytes, options });
  }

  async get(key) {
    const stored = this.objects.get(key);
    if (!stored) return null;
    return {
      body: new Blob([stored.bytes]).stream(),
      json: async () => JSON.parse(new TextDecoder().decode(stored.bytes)),
      customMetadata: stored.options.customMetadata,
      httpMetadata: stored.options.httpMetadata
    };
  }

  async head(key) {
    return this.objects.has(key) ? {} : null;
  }

  async delete(keys) {
    for (const key of Array.isArray(keys) ? keys : [keys]) this.objects.delete(key);
  }

  async list({ prefix, limit }) {
    const objects = [...this.objects.keys()]
      .filter((key) => key.startsWith(prefix))
      .slice(0, limit)
      .map((key) => ({ key }));
    return { objects, truncated: false, cursor: undefined };
  }
}

function createEnvironment() {
  return {
    ALLOWED_ORIGIN: "https://game.example",
    ADMIN_TOKEN: "moderator-test-token",
    WORKSHOP: new MemoryBucket(),
    UPLOAD_LIMITER: { limit: async () => ({ success: true }) }
  };
}

async function submitMod(env, id = "shared-example") {
  const form = new FormData();
  form.append("file", new Blob([new Uint8Array([0x50, 0x4b, 0x03, 0x04, 1, 2])]), "mod.zip");
  form.append("metadata", JSON.stringify({
    id,
    name: "Shared Example",
    description: "Test package",
    author: "Test Author",
    version: "1.0.0"
  }));
  const request = new Request("https://worker.example/submit", {
    method: "POST",
    headers: {
      Origin: env.ALLOWED_ORIGIN,
      "CF-Connecting-IP": "192.0.2.1"
    },
    body: form
  });
  return workshopWorker.fetch(request, env);
}

test("keeps uploaded mods private until a moderator publishes them", async () => {
  const env = createEnvironment();
  const submitted = await submitMod(env);
  assert.equal(submitted.status, 202);
  const { submissionId } = await submitted.json();

  const catalogResponse = await workshopWorker.fetch(
    new Request("https://worker.example/catalog", { headers: { Origin: env.ALLOWED_ORIGIN } }),
    env
  );
  assert.deepEqual(await catalogResponse.json(), []);

  const unauthorized = await workshopWorker.fetch(
    new Request("https://worker.example/admin/pending"),
    { ...env, ADMIN_TOKEN: undefined }
  );
  assert.equal(unauthorized.status, 503);

  const pendingResponse = await workshopWorker.fetch(
    new Request("https://worker.example/admin/pending", {
      headers: { Authorization: "Bearer " + env.ADMIN_TOKEN }
    }),
    env
  );
  const pending = await pendingResponse.json();
  assert.equal(pending.submissions[0].submissionId, submissionId);

  const publishResponse = await workshopWorker.fetch(
    new Request("https://worker.example/admin/publish/" + submissionId, {
      method: "POST",
      headers: { Authorization: "Bearer " + env.ADMIN_TOKEN }
    }),
    env
  );
  assert.equal(publishResponse.status, 200);

  const publishedCatalog = await workshopWorker.fetch(
    new Request("https://worker.example/catalog", { headers: { Origin: env.ALLOWED_ORIGIN } }),
    env
  );
  const entries = await publishedCatalog.json();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].id, "shared-example");
  assert.equal(entries[0].url, "/mods/shared-example.zip");
});

test("rejects uploads from other browser origins", async () => {
  const env = createEnvironment();
  const request = new Request("https://worker.example/catalog", {
    headers: { Origin: "https://attacker.example" }
  });
  const result = await workshopWorker.fetch(request, env);
  assert.equal(result.status, 403);
});
