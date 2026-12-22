const MAX_UPLOAD_SIZE = 12 * 1024 * 1024;
const MOD_ID_PATTERN = /^[a-z0-9][a-z0-9-]{0,63}$/;

function response(body, status, origin, headers = {}) {
  const resultHeaders = new Headers(headers);
  resultHeaders.set("X-Content-Type-Options", "nosniff");
  if (origin) {
    resultHeaders.set("Access-Control-Allow-Origin", origin);
    resultHeaders.set("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
    resultHeaders.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
    resultHeaders.set("Vary", "Origin");
  }
  return new Response(body, { status, headers: resultHeaders });
}

function json(data, status, origin) {
  return response(JSON.stringify(data), status, origin, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store"
  });
}

function isAllowedOrigin(request, env) {
  const origin = request.headers.get("Origin");
  return !origin || origin === env.ALLOWED_ORIGIN;
}

function constantTimeEqual(left, right) {
  if (typeof left !== "string" || typeof right !== "string" || left.length !== right.length) return false;
  let mismatch = 0;
  for (let index = 0; index < left.length; index++) mismatch |= left.charCodeAt(index) ^ right.charCodeAt(index);
  return mismatch === 0;
}

function isModerator(request, env) {
  const token = env.ADMIN_TOKEN;
  if (!token) return false;
  return constantTimeEqual(request.headers.get("Authorization") || "", "Bearer " + token);
}

function readSubmissionMetadata(value) {
  let metadata;
  try {
    metadata = JSON.parse(value);
  } catch (error) {
    return null;
  }
  if (!metadata || typeof metadata !== "object" || Array.isArray(metadata) ||
      !MOD_ID_PATTERN.test(String(metadata.id || ""))) return null;

  const name = String(metadata.name || "").trim();
  const description = String(metadata.description || "").trim();
  const author = String(metadata.author || "").trim();
  const version = String(metadata.version || "").trim();
  if (!name || name.length > 80 || description.length > 300 ||
      !author || author.length > 60 || !version || version.length > 32) return null;

  return {
    id: String(metadata.id),
    name,
    description,
    author,
    version
  };
}

async function readJsonObject(bucket, key) {
  const object = await bucket.get(key);
  if (!object) return null;
  try {
    return await object.json();
  } catch (error) {
    return null;
  }
}

async function listPublished(bucket) {
  const entries = [];
  let cursor;
  do {
    const page = await bucket.list({ prefix: "published/", cursor, limit: 1000 });
    for (const object of page.objects) {
      if (!object.key.endsWith(".json")) continue;
      const metadata = await readJsonObject(bucket, object.key);
      if (!metadata || !MOD_ID_PATTERN.test(String(metadata.id || ""))) continue;
      entries.push({
        id: metadata.id,
        name: metadata.name,
        description: metadata.description,
        author: metadata.author,
        version: metadata.version,
        url: "/mods/" + encodeURIComponent(metadata.id) + ".zip"
      });
    }
    cursor = page.truncated ? page.cursor : undefined;
  } while (cursor);
  return entries;
}

async function handleSubmit(request, env, origin) {
  if (!env.UPLOAD_LIMITER) return json({ error: "Workshop upload rate limiting is not configured." }, 503, origin);
  const rate = await env.UPLOAD_LIMITER.limit({ key: request.headers.get("CF-Connecting-IP") || "unknown" });
  if (!rate.success) return json({ error: "Too many uploads. Please try again later." }, 429, origin);
  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_UPLOAD_SIZE + 32 * 1024) {
    return json({ error: "ZIP files must be 12 MB or smaller." }, 413, origin);
  }

  const form = await request.formData();
  const file = form.get("file");
  const rawMetadata = String(form.get("metadata") || "");
  const metadata = rawMetadata.length <= 2048 ? readSubmissionMetadata(rawMetadata) : null;
  if (!metadata || !file || typeof file.arrayBuffer !== "function") {
    return json({ error: "Upload a ZIP file with valid mod metadata." }, 400, origin);
  }
  if (file.size < 4 || file.size > MAX_UPLOAD_SIZE) {
    return json({ error: "ZIP files must be between 4 bytes and 12 MB." }, 413, origin);
  }
  const signature = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  if (signature[0] !== 0x50 || signature[1] !== 0x4b ||
      ![0x03, 0x05, 0x07].includes(signature[2]) || ![0x04, 0x06, 0x08].includes(signature[3])) {
    return json({ error: "The uploaded file is not a ZIP archive." }, 400, origin);
  }

  const submissionId = crypto.randomUUID();
  const baseKey = "pending/" + submissionId;
  const submittedAt = new Date().toISOString();
  await env.WORKSHOP.put(baseKey + ".zip", file.stream(), {
    httpMetadata: { contentType: "application/zip" },
    customMetadata: { submittedAt }
  });
  await env.WORKSHOP.put(baseKey + ".json", JSON.stringify({
    ...metadata,
    submissionId,
    submittedAt
  }), {
    httpMetadata: { contentType: "application/json; charset=utf-8" }
  });
  return json({ submissionId, status: "pending-review" }, 202, origin);
}

async function handleAdmin(request, url, env, origin) {
  if (!isModerator(request, env)) return json({ error: "Moderator authorization required." }, env.ADMIN_TOKEN ? 401 : 503, origin);

  if (request.method === "GET" && url.pathname === "/admin/pending") {
    const options = { prefix: "pending/", limit: 100 };
    const cursor = url.searchParams.get("cursor");
    if (cursor) options.cursor = cursor;
    const page = await env.WORKSHOP.list(options);
    const submissions = [];
    for (const object of page.objects) {
      if (!object.key.endsWith(".json")) continue;
      const metadata = await readJsonObject(env.WORKSHOP, object.key);
      if (metadata) submissions.push(metadata);
    }
    return json({ submissions, truncated: page.truncated, cursor: page.truncated ? page.cursor : null }, 200, origin);
  }

  const pendingMatch = /^\/admin\/pending\/([0-9a-f-]{36})\.zip$/i.exec(url.pathname);
  if (request.method === "GET" && pendingMatch) {
    const object = await env.WORKSHOP.get("pending/" + pendingMatch[1] + ".zip");
    if (!object) return json({ error: "Submission not found." }, 404, origin);
    return response(object.body, 200, origin, {
      "Content-Type": "application/zip",
      "Content-Disposition": 'attachment; filename="submission.zip"',
      "Cache-Control": "no-store"
    });
  }

  const actionMatch = /^\/admin\/(publish|reject)\/([0-9a-f-]{36})$/.exec(url.pathname);
  if (request.method === "POST" && actionMatch) {
    const [, action, submissionId] = actionMatch;
    const baseKey = "pending/" + submissionId;
    const metadata = await readJsonObject(env.WORKSHOP, baseKey + ".json");
    const archive = await env.WORKSHOP.get(baseKey + ".zip");
    if (!metadata || !archive) return json({ error: "Submission not found." }, 404, origin);
    if (action === "publish") {
      if (!MOD_ID_PATTERN.test(String(metadata.id || ""))) return json({ error: "Submission has an invalid mod ID." }, 400, origin);
      const publishedBase = "published/" + metadata.id;
      if (await env.WORKSHOP.head(publishedBase + ".json")) {
        return json({ error: "A mod with this ID is already published." }, 409, origin);
      }
      await env.WORKSHOP.put(publishedBase + ".zip", archive.body, {
        httpMetadata: { contentType: "application/zip" }
      });
      await env.WORKSHOP.put(publishedBase + ".json", JSON.stringify(metadata), {
        httpMetadata: { contentType: "application/json; charset=utf-8" }
      });
    }
    await env.WORKSHOP.delete([baseKey + ".zip", baseKey + ".json"]);
    return json({ status: action === "publish" ? "published" : "rejected" }, 200, origin);
  }
  return json({ error: "Not found." }, 404, origin);
}

export default {
  async fetch(request, env) {
    const origin = request.headers.get("Origin");
    if (!isAllowedOrigin(request, env)) return json({ error: "Origin is not allowed." }, 403, null);
    if (request.method === "OPTIONS") {
      return response(null, 204, origin, { "Access-Control-Max-Age": "86400" });
    }

    const url = new URL(request.url);
    try {
      if (request.method === "GET" && url.pathname === "/catalog") {
        return json(await listPublished(env.WORKSHOP), 200, origin);
      }
      if (request.method === "POST" && url.pathname === "/submit") {
        return await handleSubmit(request, env, origin);
      }
      const modMatch = /^\/mods\/([a-z0-9][a-z0-9-]{0,63})\.zip$/i.exec(url.pathname);
      if (request.method === "GET" && modMatch) {
        const object = await env.WORKSHOP.get("published/" + modMatch[1] + ".zip");
        if (!object) return json({ error: "Mod not found." }, 404, origin);
        return response(object.body, 200, origin, {
          "Content-Type": "application/zip",
          "Content-Disposition": 'attachment; filename="' + modMatch[1] + '.zip"',
          "Cache-Control": "public, max-age=300",
          "Cross-Origin-Resource-Policy": "cross-origin"
        });
      }
      if (url.pathname.startsWith("/admin/")) return await handleAdmin(request, url, env, origin);
      return json({ error: "Not found." }, 404, origin);
    } catch (error) {
      console.error("Workshop Worker request failed", error);
      return json({ error: "Workshop request failed. Please try again later." }, 500, origin);
    }
  }
};
