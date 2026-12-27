/**
 * Shared Gemini Vision (`gemini-2.5-flash`) JSON extraction client used by both
 * watermark OCR fallback (`photoValidator.js`) and hybrid SOP vision (`sopVisionClassifier.js`).
 */
async function callGeminiVisionJson({
    imageBuffer,
    mimeType = 'image/jpeg',
    apiKey,
    prompt,
    fetchImpl = globalThis.fetch,
    errorLabel = 'Gemini Vision API',
    timeoutMs = 30000,
}) {
    const key = String(apiKey || '').trim();
    if (!key) return null;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(key)}`;
    const b64 = imageBuffer.toString('base64');

    const init = {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            contents: [
                {
                    parts: [
                        { text: prompt },
                        { inline_data: { mime_type: mimeType || 'image/jpeg', data: b64 } },
                    ],
                },
            ],
            generationConfig: {
                responseMimeType: 'application/json',
                temperature: 0,
            },
        }),
    };
    if (typeof AbortSignal?.timeout === 'function' && timeoutMs > 0) {
        init.signal = AbortSignal.timeout(timeoutMs);
    }

    const res = await fetchImpl(url, init);

    if (!res.ok) {
        throw new Error(`${errorLabel} failed (HTTP ${res.status})`);
    }
    const data = await res.json();
    const text =
        data?.candidates?.[0]?.content?.parts?.map((p) => p.text || '').join('') || '';
    const cleaned = text.replace(/^```json\s*/i, '').replace(/```\s*$/i, '').trim();
    if (!cleaned) return null;
    return JSON.parse(cleaned);
}

module.exports = { callGeminiVisionJson };
