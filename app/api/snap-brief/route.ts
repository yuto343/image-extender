import { NextRequest, NextResponse } from 'next/server'
import { resolveProvider } from '@/app/lib/provider'
import { openaiChatCompletion } from '@/app/lib/openaiServer'

// ART DIRECTOR — call #1 of the snap pipeline (Buildings / Objects).
//
// A text model proposes the next batch of DISTINCT item ideas for the given
// subject (e.g. "building" or "object"), avoiding everything already made. The
// image model (call #2) then paints exactly one per idea on its own canvas.
const DEFAULT_MODEL = 'google/gemini-2.0-flash-001'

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

interface SnapIdea {
  category: string
  description: string
}

function parseIdeas(raw: string): SnapIdea[] {
  if (!raw) return []
  let text = raw.trim()
  text = text.replace(/^```(?:json)?\s*/i, '').replace(/\s*```$/i, '')
  const tryParse = (s: string): unknown => {
    try {
      return JSON.parse(s)
    } catch {
      return null
    }
  }
  let data: unknown = tryParse(text)
  if (!data) {
    const arrStart = text.indexOf('[')
    const arrEnd = text.lastIndexOf(']')
    if (arrStart !== -1 && arrEnd > arrStart) data = tryParse(text.slice(arrStart, arrEnd + 1))
  }
  if (!data) {
    const objStart = text.indexOf('{')
    const objEnd = text.lastIndexOf('}')
    if (objStart !== -1 && objEnd > objStart) data = tryParse(text.slice(objStart, objEnd + 1))
  }
  const obj = data && typeof data === 'object' ? (data as Record<string, unknown>) : null
  const arr: unknown[] = Array.isArray(data)
    ? data
    : obj && Array.isArray(obj.items)
      ? (obj.items as unknown[])
      : obj && Array.isArray(obj.buildings)
        ? (obj.buildings as unknown[])
        : obj && Array.isArray(obj.objects)
          ? (obj.objects as unknown[])
          : obj && Array.isArray(obj.props)
            ? (obj.props as unknown[])
            : []
  const ideas: SnapIdea[] = []
  for (const item of arr) {
    if (!item || typeof item !== 'object') continue
    const o = item as Record<string, unknown>
    const category =
      typeof o.category === 'string'
        ? o.category.trim().toLowerCase()
        : typeof o.kind === 'string'
          ? o.kind.trim().toLowerCase()
          : ''
    const description =
      typeof o.description === 'string'
        ? o.description.trim()
        : typeof o.brief === 'string'
          ? o.brief.trim()
          : ''
    if (description) {
      ideas.push({ category: category || description.split(/\s+/)[0].toLowerCase(), description })
    }
  }
  return ideas
}

export async function POST(request: NextRequest) {
  try {
    const { prompt, sceneBrief, artStyle, apiKey, model, count, existing, hasStyleRef, subject, subjectPlural } =
      await request.json()

    const subj = (typeof subject === 'string' && subject.trim()) ? subject.trim() : 'object'
    const subjPlural =
      typeof subjectPlural === 'string' && subjectPlural.trim() ? subjectPlural.trim() : `${subj}s`

    const promptText = typeof prompt === 'string' ? prompt.trim() : ''
    const hasRef = hasStyleRef === true
    if (!promptText && !hasRef) {
      return NextResponse.json(
        { error: 'Provide a description or a style reference image' },
        { status: 400 }
      )
    }

    const provider = resolveProvider(model)
    const clientKey = typeof apiKey === 'string' && apiKey.trim() ? apiKey.trim() : ''
    const upstreamKey =
      clientKey ||
      (provider === 'openai' ? process.env.OPENAI_API_KEY : process.env.OPENROUTER_API_KEY)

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

    const modelId = typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL

    const n = Math.max(1, Math.min(24, Math.round(Number(count) || 4)))
    const existingList: string[] = Array.isArray(existing)
      ? existing.map((s) => (typeof s === 'string' ? s.trim().toLowerCase() : '')).filter(Boolean)
      : []

    const styleLine =
      artStyle && artStyleDescriptions[artStyle]
        ? `\nArt style: ${artStyleDescriptions[artStyle]}.`
        : ''
    const sceneLine =
      typeof sceneBrief === 'string' && sceneBrief.trim()
        ? `\nShared scene direction: ${sceneBrief.trim()}`
        : ''
    const refLine = hasRef
      ? `\nA STYLE REFERENCE IMAGE was provided defining the look. Propose ${subjPlural} that fit that world${promptText ? '' : ' (no text description was given — infer the setting from the reference)'}.`
      : ''
    const existingBlock = existingList.length
      ? `\n\nThe set ALREADY contains these ${subj} kinds — do NOT propose any of these, or any obvious variant of them:\n${existingList.join(', ')}.`
      : ''

    const rangeHint =
      subj === 'building'
        ? 'homes/cottages, towers, shops/markets, inns/taverns, workshops/smithies, temples/shrines, barns/storehouses, gatehouses/walls, wells/fountains, mills, civic/grand buildings, ruins'
        : 'tools, weapons, containers (crates/barrels/chests/jars), furniture, plants & natural objects, food & drink, treasure & gems, devices/gadgets, signage, decorations, light sources, debris — whatever fits the world'

    const systemPrompt = `You are the ART DIRECTOR for a set of standalone ${subjPlural} (single ${subj} sprites) for a side-view 2D game. Your job is to decide WHICH ${subjPlural} to create next so the set is varied and believable for the world.

You are given the world/style description (and/or a style reference) plus the ${subj} kinds already made. Propose the NEXT batch of distinct ${subjPlural}.

Hard rules:
- Propose EXACTLY ${n} ${subjPlural}.
- Every item must be a DIFFERENT KIND from each other AND from everything already made. No near-duplicates, no re-skins, no "another X".
- Reach across the full range that fits the world: ${rangeHint}. Always stay TRUE to the given world/style and palette.
- Each item is a SINGLE standalone ${subj} shown in flat 2D side-view (no scenes, no characters, no ground/terrain around it).

Output STRICT JSON only — no prose, no markdown fences. Schema:
{"items":[{"category":"<single lowercase word for the kind>","description":"<one vivid sentence, 8-18 words, describing the ${subj} to paint>"}]}`

    const userPrompt = `World / style: "${promptText || '(see style reference)'}"${styleLine}${sceneLine}${refLine}${existingBlock}

Propose ${n} distinct ${subjPlural} as strict JSON.`

    const messages = [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: userPrompt },
    ]

    let data: any
    if (provider === 'openai') {
      const result = await openaiChatCompletion({
        apiKey: upstreamKey,
        messages,
        maxTokens: 900,
        temperature: 1.0,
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
          'X-Title': 'AI Image Extender - Snap Art Director',
        },
        body: JSON.stringify({
          model: modelId,
          messages,
          max_tokens: 900,
          temperature: 1.0,
        }),
      })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        return NextResponse.json(
          { error: errorData.error?.message || 'Failed to generate brief' },
          { status: response.status }
        )
      }
      data = await response.json()
    }

    const content = data.choices?.[0]?.message?.content
    const raw =
      typeof content === 'string'
        ? content
        : Array.isArray(content)
          ? content.map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : '')).join('')
          : ''

    const ideas = parseIdeas(raw).slice(0, n)
    if (ideas.length === 0) {
      return NextResponse.json({ error: 'Art director returned no usable ideas' }, { status: 500 })
    }

    return NextResponse.json({ ideas })
  } catch (error) {
    console.error('Error in snap-brief route:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}
