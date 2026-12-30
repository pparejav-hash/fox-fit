const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "Content-Type, Authorization",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json; charset=utf-8",
};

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
      body: JSON.stringify({
        error: "Falta la variable GEMINI_API_KEY en Netlify (Llaves y secretos).",
      }),
    };
  }

  try {
    const body = JSON.parse(event.body || "{}");
    const modelName = "gemini-3.8-flash";

    let geminiPayload;
    if (body.payload && typeof body.payload === "object") {
      geminiPayload = { ...body.payload };
    } else if (Array.isArray(body.contents)) {
      geminiPayload = {
        contents: body.contents,
        ...(body.systemInstruction ? { systemInstruction: body.systemInstruction } : {}),
        ...(body.generationConfig ? { generationConfig: body.generationConfig } : {}),
        ...(body.safetySettings ? { safetySettings: body.safetySettings } : {}),
      };
    } else {
      const parts = [];
      if (body.prompt) {
        parts.push({ text: String(body.prompt) });
      }
      if (body.imageBase64) {
        const cleanBase64 = String(body.imageBase64).replace(/^data:[^;]+;base64,/, "");
        parts.push({
          inlineData: {
            mimeType: body.mimeType || "image/jpeg",
            data: cleanBase64,
          },
        });
      }
      if (parts.length === 0) {
        return {
          statusCode: 400,
          headers: CORS_HEADERS,
          body: JSON.stringify({ error: "Solicitud vacía: envía 'contents' o 'prompt'." }),
        };
      }

      geminiPayload = { contents: [{ role: "user", parts }] };

      if (body.systemInstruction) {
        geminiPayload.systemInstruction =
          typeof body.systemInstruction === "string"
            ? { parts: [{ text: body.systemInstruction }] }
            : body.systemInstruction;
      }
    }

    // Desactiva el pensamiento largo para responder en ~1-2 segundos
    geminiPayload.generationConfig = {
      ...(geminiPayload.generationConfig || {}),
      ...(body.jsonMode ? { responseMimeType: "application/json" } : {}),
      thinkingConfig: { thinkingBudget: 0 },
    };

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      modelName
    )}:generateContent?key=${encodeURIComponent(apiKey)}`;

    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 22000);

    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(geminiPayload),
      signal: controller.signal,
    });
    clearTimeout(timeoutId);

    const data = await response.json();

    if (!response.ok) {
      return {
        statusCode: response.status,
        headers: CORS_HEADERS,
        body: JSON.stringify({
          error: data?.error?.message || "Error al consultar la API de Gemini.",
          details: data,
        }),
      };
    }

    const text =
      data?.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("") || "";

    return {
      statusCode: 200,
      headers: CORS_HEADERS,
      body: JSON.stringify({ ...data, text }),
    };
  } catch (err) {
    const isTimeout = err.name === "AbortError";
    return {
      statusCode: isTimeout ? 504 : 500,
      headers: CORS_HEADERS,
      body: JSON.stringify({
        error: isTimeout
          ? "La API de Gemini tardó demasiado en responder."
          : "Error interno en la función de Netlify.",
        details: err.message,
      }),
    };
  }
};
