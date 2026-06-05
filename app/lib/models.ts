'use client'

import { resolveProvider, type Provider } from '@/app/lib/provider'

export type ModelOption = {
  value: string
  label: string
  hint?: string
  /**
   * Max best-of-N attempts for horizontal extensions on this model.
   * Slow models (GPT-5.4-image-2 takes ~4 min/call) get 1 to avoid
   * multi-minute blind waits; fast models get 3 for seam-quality picking.
   */
  maxAttempts: number
  /** Rough single-call expected duration, shown to the user as guidance. */
  approxSecondsPerCall: number
}

/** Which upstream a model value routes to (derived from its prefix). */
export function modelProvider(value: string): Provider {
  return resolveProvider(value)
}


export const MODELS: ModelOption[] = [
  {
    // OpenAI's own Images API (BYO OpenAI key), NOT via OpenRouter.
    value: 'openai-direct/gpt-image-2',
    label: 'ChatGPT Image 2.0 (OpenAI direct)',
    hint: 'OpenAI API key · gpt-image-2 · Images API',
    maxAttempts: 1,
    approxSecondsPerCall: 60,
  },
  {
    value: 'openai/gpt-5.4-image-2',
    label: 'GPT-5.4 Image 2',
    hint: 'OpenRouter · high fidelity · slower',
    maxAttempts: 1,
    approxSecondsPerCall: 240,
  },
  {
    value: 'google/gemini-3-pro-image-preview',
    label: 'Gemini 3 Pro Image',
    hint: 'Nano Banana Pro · highest fidelity',
    maxAttempts: 1,
    approxSecondsPerCall: 75,
  },
  {
    value: 'google/gemini-3.1-flash-image-preview',
    label: 'Gemini 3 Flash Image',
    hint: 'Nano Banana 2 · fast · default',
    maxAttempts: 3,
    approxSecondsPerCall: 18,
  },
  {
    value: 'google/gemini-2.5-flash-image',
    label: 'Gemini 2.5 Flash Image',
    hint: 'Nano Banana · stable',
    maxAttempts: 3,
    approxSecondsPerCall: 15,
  },
]


export const DEFAULT_MODEL = 'openai-direct/gpt-image-2'

export function getModelConfig(value: string): ModelOption {
  return (
    MODELS.find((m) => m.value === value) ||
    MODELS.find((m) => m.value === DEFAULT_MODEL) ||
    MODELS[0]
  )
}

export function skipsArtDirectorReview(value: string): boolean {
  return value.toLowerCase().startsWith('openai/gpt-')
}


export function maskKey(key: string): string {
  if (!key) return ''
  const tail = key.slice(-4)
  return `${'•'.repeat(Math.max(4, Math.min(20, key.length - 4)))}${tail}`
}

// ─────────────────────────────────────────────────────────────────────────────
// Art styles — flat list with optional grouping for the dropdown
// ─────────────────────────────────────────────────────────────────────────────

