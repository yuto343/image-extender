import { NextRequest, NextResponse } from 'next/server'
import { resolveProvider } from '@/app/lib/provider'
import { openaiChatCompletion } from '@/app/lib/openaiServer'

const DEFAULT_MODEL = 'google/gemini-2.0-flash-001'
// Vision-capable text model for deriving a brief from a reference image. The
// image-generation models the client uses elsewhere are tuned for image
// OUTPUT, so for reading an image and writing prose we force a multimodal
// text model regardless of the model the client passes.
const VISION_MODEL = 'google/gemini-2.0-flash-001'

const artStyleDescriptions: Record<string, string> = {
  cinematic: 'cinematic photography with dramatic lighting and film grain',
  vintage: 'vintage film photography with faded colors and retro feel',
  'black-white': 'black and white photography with rich contrast',
  'oil-painting': 'oil painting style with visible brush strokes and rich textures',
  watercolor: 'watercolor painting with soft washes and flowing colors',
  impressionism: 'impressionist painting style with loose brushwork',
  'digital-art': 'digital art with smooth gradients and modern aesthetics',
  cyberpunk: 'cyberpunk style with neon colors and futuristic elements',
  vaporwave: 'vaporwave aesthetic with pastel colors and retro-futuristic vibes',
  'low-poly': 'low poly 3D art with geometric faceted surfaces',
  'pixel-art': 'pixel art style with retro video game aesthetics',
  '3d-render': '3D rendered look with realistic lighting and materials',
  anime: 'anime/manga style with bold lines and vibrant colors',
  cartoon: 'cartoon illustration with exaggerated features',
  'studio-ghibli': 'Studio Ghibli animation style with whimsical hand-drawn aesthetics',
  fantasy: 'fantasy art with magical and ethereal elements',
  'sci-fi': 'science fiction with futuristic technology and environments',
}

export async function POST(request: NextRequest) {
  try {
    const { anchorPrompt, anchorImage, artStyle, apiKey, model } =
      await request.json()

    const hasImage =
      typeof anchorImage === 'string' && anchorImage.startsWith('data:image/')
    const hasPrompt =
      typeof anchorPrompt === 'string' && !!anchorPrompt.trim()

    if (!hasImage && !hasPrompt) {
      return NextResponse.json(
        { error: 'Missing anchor prompt or reference image' },
        { status: 400 }
      )
    }

    const provider = resolveProvider(model)
    const clientKey =
      typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : ''
    const upstreamKey =
      clientKey ||
      (provider === 'openai'
        ? process.env.OPENAI_API_KEY
        : process.env.OPENROUTER_API_KEY)

    if (!upstreamKey) {
      return NextResponse.json(
        {
          error:
            provider === 'openai'
              ? 'OpenAI API key missing. Add one in Settings.'
              : 'OpenRouter API key missing. Add one in Settings.',
        },
        { status: 401 }
      )
    }

    // Prefer the client's chosen model (the user definitely has access to it,
    // and the image-output Gemini models are multimodal so they read images
    // fine). Only fall back to a default when none was provided — a vision
    // model for the image path, the text default otherwise.
    const modelId =
      typeof model === 'string' && model.trim()
        ? model.trim()
        : hasImage
          ? VISION_MODEL
          : DEFAULT_MODEL

    const styleLine =
      artStyle && artStyleDescriptions[artStyle]
        ? `\nArt style: ${artStyleDescriptions[artStyle]}.`
        : ''

    const sharedBriefRules = `Rules for your brief:
- 3–5 sentences, plain text only — no markdown, no bullet lists, no headers.
- Capture: setting/environment, time of day, lighting quality, color palette (name specific colors), art style, mood/atmosphere.
- Lighting must be ambient and horizontally even (no sun/moon on one side) because the sky layer will tile horizontally in-game.
- Write as instructions an artist would follow when painting matching layers behind the foreground — not layer-specific composition rules.`

    const systemPrompt = hasImage
      ? `You help game designers build multi-layer parallax backgrounds. You are shown a REFERENCE IMAGE. Write a concise SCENE BRIEF capturing its art direction so an artist can paint matching parallax layers (near foreground, mid-ground, far distance, sky/back) that feel like the same world as the reference.

${sharedBriefRules}
- Describe the WORLD and its visual style as if instructing the artist directly. Do NOT mention that you were shown an image, do NOT say "the reference" or "the image".`
      : `You help game designers build multi-layer parallax backgrounds. Given the prompt used for the NEAR (foreground) anchor layer, write a concise SCENE BRIEF that every other layer (mid-ground, far distance, sky/back) must follow so the final composite feels like one cohesive world.

${sharedBriefRules}
- Do NOT repeat the anchor prompt verbatim; distill the shared art direction.`

    const userMessage = hasImage
      ? {
          role: 'user' as const,
          content: [
            { type: 'image_url', image_url: { url: anchorImage } },
            {
              type: 'text',
              text: `Write the shared scene brief for parallax layers that match the world and art direction of this reference image.${styleLine}`,
            },
          ],
        }
      : {
          role: 'user' as const,
          content: `Near (foreground) layer prompt:
"${anchorPrompt.trim()}"${styleLine}

Write the shared scene brief for all parallax layers.`,
        }

    const messages = [
      { role: 'system', content: systemPrompt },
      userMessage,
    ]

    let data: any
    if (provider === 'openai') {
      const result = await openaiChatCompletion({
        apiKey: upstreamKey,
        messages,
        maxTokens: 400,
        temperature: 0.4,
      })
      if (!result.ok) {
        return NextResponse.json({ error: result.error }, { status: result.status })
      }
      data = result.data
    } else {
      const response = await fetch('https://openrouter.ai/api/v1/chat/completions', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${upstreamKey}`,
          'Content-Type': 'application/json',
          'HTTP-Referer': request.headers.get('referer') || 'http://localhost:3000',
          'X-Title': 'AI Image Extender - Scene Brief',
        },
        body: JSON.stringify({
          model: modelId,
          messages,
          max_tokens: 400,
          temperature: 0.4,
        }),
      })

      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        return NextResponse.json(
          { error: errorData.error?.message || 'Failed to generate scene brief' },
          { status: response.status }
        )
      }

      data = await response.json()
    }

    const content = data.choices?.[0]?.message?.content
    const sceneBrief =
      typeof content === 'string'
        ? content.trim()
        : Array.isArray(content)
          ? content
              .map((p: { text?: string; type?: string }) =>
                typeof p?.text === 'string' ? p.text : ''
              )
              .join('')
              .trim()
          : ''

    if (!sceneBrief) {
      return NextResponse.json(
        { error: 'No scene brief returned from model' },
        { status: 500 }
      )
    }

    return NextResponse.json({ sceneBrief })
  } catch (error) {
    console.error('Error in scene-brief route:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}
