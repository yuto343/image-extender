import { NextRequest, NextResponse } from 'next/server'
import { resolveProvider } from '@/app/lib/provider'
import { openaiChatCompletion } from '@/app/lib/openaiServer'

// Tiny translation helper — turns a non-English (e.g. Japanese) prompt into a
// natural English image-generation prompt before it reaches the image model.
// Uses the same OpenRouter / OpenAI-direct provider split as the other text
// routes. Returns { text } (the original text is echoed back on any soft
// failure so generation can still proceed).
const DEFAULT_MODEL = 'google/gemini-2.0-flash-001'

export async function POST(request: NextRequest) {
  try {
    const { text, apiKey, model } = await request.json()

    const source = typeof text === 'string' ? text.trim() : ''
    if (!source) return NextResponse.json({ text: '' })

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

    const modelId =
      typeof model === 'string' && model.trim() ? model.trim() : DEFAULT_MODEL

    const messages = [
      {
        role: 'system',
        content:
          'You are a translator for image-generation prompts. Translate the user text into natural, fluent English suitable as an image prompt. Preserve the meaning and any concrete visual details. Output ONLY the translation — no quotes, no labels, no commentary. If the text is already English, return it unchanged.',
      },
      { role: 'user', content: source },
    ]

    let data: any
    if (provider === 'openai') {
      const result = await openaiChatCompletion({
        apiKey: upstreamKey,
        messages,
        maxTokens: 500,
        temperature: 0.2,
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
          'X-Title': 'AI Image Extender - Translate',
        },
        body: JSON.stringify({
          model: modelId,
          messages,
          max_tokens: 500,
          temperature: 0.2,
        }),
      })
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({}))
        return NextResponse.json(
          { error: errorData.error?.message || 'Failed to translate' },
          { status: response.status }
        )
      }
      data = await response.json()
    }

    const content = data.choices?.[0]?.message?.content
    const translated =
      typeof content === 'string'
        ? content.trim()
        : Array.isArray(content)
          ? content
              .map((p: { text?: string }) => (typeof p?.text === 'string' ? p.text : ''))
              .join('')
              .trim()
          : ''

    return NextResponse.json({ text: translated || source })
  } catch (error) {
    console.error('Error in translate route:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  }
}
