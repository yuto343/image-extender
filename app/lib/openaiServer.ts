// Server-only wrappers around OpenAI's own REST API.
//
// Used by the API routes when the selected model is an `openai-direct/*` one
// (see app/lib/provider.ts). NEVER import this from a client component — it is
// meant to run inside route handlers where the OpenAI key is available.

import { toOpenAiModelId } from '@/app/lib/provider'

const OPENAI_BASE = 'https://api.openai.com/v1'

// Vision-capable chat model used for the text tasks (scene/prop briefs and
// sprite/tile reviews) when the user is on an OpenAI-direct image model. The
// image model itself (gpt-image-2) can't read images or write prose, so these
// tasks need a separate companion model. Override via env if you have access
// to a newer one (e.g. a gpt-5 vision model).
export const OPENAI_TEXT_MODEL = process.env.OPENAI_TEXT_MODEL || 'gpt-4o'

/** OpenAI's gpt-image models only accept these canvas sizes (plus `auto`). */
type OpenAiImageSize = '1024x1024' | '1536x1024' | '1024x1536'

/** Map an arbitrary target canvas to the nearest supported OpenAI size. */
function pickImageSize(width: number, height: number): OpenAiImageSize {
  const ratio = width / height
  // Landscape, square, portrait — compare in log space so the threshold is
  // symmetric around 1:1.
  if (ratio > 1.2) return '1536x1024'
  if (ratio < 0.83) return '1024x1536'
  return '1024x1024'
}

/** Decode a `data:` URL into a Blob suitable for multipart upload. */
function dataUrlToBlob(dataUrl: string): { blob: Blob; filename: string } {
  const match = /^data:([^;,]+)?(;base64)?,([\s\S]*)$/.exec(dataUrl)
  if (!match) {
    throw new Error('Invalid data URL passed to OpenAI image edit')
  }
  const mime = match[1] || 'image/png'
  const isBase64 = !!match[2]
  const dataPart = match[3]
  const bytes = isBase64
    ? Buffer.from(dataPart, 'base64')
    : Buffer.from(decodeURIComponent(dataPart), 'utf-8')
  const ext = mime.split('/')[1]?.split('+')[0] || 'png'
  return {
    blob: new Blob([bytes], { type: mime }),
    filename: `image.${ext}`,
  }
}

function firstImageFromImagesResponse(data: any): string | null {
  const item = data?.data?.[0]
  if (!item) return null
  if (typeof item.b64_json === 'string' && item.b64_json.length > 0) {
    return `data:image/png;base64,${item.b64_json}`
  }
  if (typeof item.url === 'string' && item.url) return item.url
  return null
}

/**
 * Generate (or edit) an image via OpenAI's Images API.
 *
 * When `refImages` is non-empty we use `/v1/images/edits` (multipart) so the
 * model can condition on the attached reference(s) — this covers the parallax
 * revise/style-ref path, the tile guide, the prop ref, and the sprite
 * anchor/pose-map references. With no references we use `/v1/images/generations`.
 *
 * Returns a `data:image/png;base64,...` URL.
 */
export async function openaiGenerateImage(params: {
  apiKey: string
  model: string
  prompt: string
  width: number
  height: number
  refImages?: string[]
}): Promise<{ ok: true; imageUrl: string } | { ok: false; status: number; error: string }> {
  const { apiKey, prompt, width, height } = params
  const modelId = toOpenAiModelId(params.model) || 'gpt-image-2'
  const size = pickImageSize(width, height)
  const refImages = (params.refImages || []).filter(
    (u) => typeof u === 'string' && u.startsWith('data:image/')
  )

  let response: Response
  try {
    if (refImages.length > 0) {
      const form = new FormData()
      form.append('model', modelId)
      form.append('prompt', prompt)
      form.append('size', size)
      for (const url of refImages) {
        const { blob, filename } = dataUrlToBlob(url)
        // OpenAI accepts repeated `image[]` parts for multi-image edits.
        form.append('image[]', blob, filename)
      }
      response = await fetch(`${OPENAI_BASE}/images/edits`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      })
    } else {
      response = await fetch(`${OPENAI_BASE}/images/generations`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ model: modelId, prompt, size, n: 1 }),
      })
    }
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'OpenAI request failed',
    }
  }

  if (!response.ok) {
    const body = await response.text()
    let message = 'OpenAI image request failed'
    try {
      message = JSON.parse(body)?.error?.message || message
    } catch {
      message = body.slice(0, 500) || message
    }
    return { ok: false, status: response.status, error: message }
  }

  const data = await response.json()
  const imageUrl = firstImageFromImagesResponse(data)
  if (!imageUrl) {
    return { ok: false, status: 500, error: 'OpenAI returned no image' }
  }
  return { ok: true, imageUrl }
}

/**
 * Call OpenAI's chat-completions endpoint. The request/response shape matches
 * OpenRouter's (OpenRouter mirrors OpenAI), so the message array and the
 * `data.choices[0].message.content` parsing on the route side are identical —
 * only the base URL, auth header, and model id differ. Returns the parsed JSON
 * body on success so callers can reuse their existing extraction code.
 */
export async function openaiChatCompletion(params: {
  apiKey: string
  messages: any[]
  maxTokens?: number
  temperature?: number
  responseFormat?: { type: string }
  model?: string
}): Promise<{ ok: true; data: any } | { ok: false; status: number; error: string }> {
  let response: Response
  try {
    response = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${params.apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: params.model || OPENAI_TEXT_MODEL,
        messages: params.messages,
        ...(typeof params.maxTokens === 'number'
          ? { max_tokens: params.maxTokens }
          : {}),
        ...(typeof params.temperature === 'number'
          ? { temperature: params.temperature }
          : {}),
        ...(params.responseFormat
          ? { response_format: params.responseFormat }
          : {}),
      }),
    })
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: err instanceof Error ? err.message : 'OpenAI request failed',
    }
  }

  if (!response.ok) {
    const body = await response.text()
    let message = 'OpenAI request failed'
    try {
      message = JSON.parse(body)?.error?.message || message
    } catch {
      message = body.slice(0, 500) || message
    }
    return { ok: false, status: response.status, error: message }
  }

  return { ok: true, data: await response.json() }
}
