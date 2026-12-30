const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

const MODELS = [
  { name: "gemini-2.5-flash-lite", timeout: 6000, noThink: false },
  { name: "gemini-2.5-flash", timeout: 6000, noThink: true },
  { name: "gemini-3.8-flash", timeout: 20000, noThink: true },
];

async function callGemini(modelName, apiKey, payload, timeoutMs) {
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
    modelName
  )}:generateContent?key=${encodeURIComponent(apiKey)}`;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
    const data = await response.json();
    return { ok: response.ok, status: response.status, data };
  } finally {
    clearTimeout(timer);
  }
}

exports.handler = async function (event) {
  if (event.httpMethod === "OPTIONS") {
    return { statusCode: 204, headers: CORS_HEADERS, body: "" };
  }

  if (event.httpMethod !== "POST") {
    return {
      statusCode: 405,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Método no permitido. Usa POST." }),
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: "Falta GEMINI_API_KEY en Netlify." }),
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    let basePayload;

    if (body.payload && typeof body.payload === "object") {
      basePayload = { ...body.payload };
    } else if (Array.isArray(body.contents)) {
      basePayload = {
        contents: body.contents,
        ...(body.systemInstruction ? { systemInstruction: body.systemInstruction } : {}),
        ...(body.generationConfig ? { generationConfig: body.generationConfig } : {}),
        ...(body.safetySettings ? { safetySettings: body.safetySettings } : {}),
      };
    } else {
      const parts = [];
      if (body.prompt) parts.push({ text: String(body.prompt) });
      if (body.imageBase64) {
        const cleanBase64 = String(body.imageBase64).replace(/^data:[^;]+;base64,/, "");
        parts.push({
          inlineData: { mimeType: body.mimeType || "image/jpeg", data: cleanBase64 },
        });
      }
      if (parts.length === 0) {
        return {
          statusCode: 400,
          headers: CORS_HEADERS,
          body: JSON.stringify({ error: "Solicitud vacía." }),
        };
      }
      basePayload = { contents: [{ role: "user", parts }] };
      if (body.systemInstruction) {
        basePayload.systemInstruction =
          typeof body.systemInstruction === "string"
            ? { parts: [{ text: body.systemInstruction }] }
            : body.systemInstruction;
      }
    }

    const errors = [];

    for (const m of MODELS) {
      const payload = {
        ...basePayload,
        generationConfig: {
          maxOutputTokens: 600,
          ...(basePayload.generationConfig || {}),
          ...(body.jsonMode ? { responseMimeType: "application/json" } : {}),
          ...(m.noThink ? { thinkingConfig: { thinkingBudget: 0 } } : {}),
        },
      };

      try {
        const res = await callGemini(m.name, apiKey, payload, m.timeout);
        if (res.ok) {
          const text =
            res.data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";
          return {
            statusCode: 200,
            headers: CORS_HEADERS,
            body: JSON.stringify({ ...res.data, text, modelUsed: m.name }),
          };
        }
        errors.push(`${m.name}: ${res.data?.error?.message || res.status}`);
      } catch (e) {
        errors.push(`${m.name}: ${e.name === "AbortError" ? "tiempo agotado" : e.message}`);
      }
    }

    return {
      statusCode: 502,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: errors.join(" | ") }),
    };
  } catch (err) {
    return {
      statusCode: 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({ error: err.message }),
    };
  }
};
