// Provider routing shared between client and server.
//
// The app supports two upstreams:
//   • OpenRouter  — chat-completions with `modalities:['image','text']`
//                   (the historical default; all `google/*` and `openai/*`
//                   models go here, where `openai/*` is OpenRouter's proxy).
//   • OpenAI direct — OpenAI's own REST API. Image models hit the Images API
//                   (`/v1/images/{generations,edits}`); brief/review text
//                   tasks hit `/v1/chat/completions` with a vision model.
//
// To tell them apart WITHOUT threading an extra request field through all 15
// client call sites, OpenAI-direct models carry a self-identifying prefix on
// their model value: `openai-direct/<openai-model-id>`. The routes inspect the
// `model` string and pick the upstream + strip the prefix accordingly.

export type Provider = 'openai' | 'openrouter'

/** Prefix marking a model value as "call OpenAI's own API directly". */
export const OPENAI_DIRECT_PREFIX = 'openai-direct/'

/** Which upstream a given model value should be routed to. */
export function resolveProvider(model: string | undefined | null): Provider {
  return typeof model === 'string' && model.startsWith(OPENAI_DIRECT_PREFIX)
    ? 'openai'
    : 'openrouter'
}

/**
 * Strip the routing prefix to get the bare OpenAI model id the OpenAI API
 * expects (e.g. `openai-direct/gpt-image-2` → `gpt-image-2`). Returns the
 * input unchanged when it isn't an OpenAI-direct value.
 */
export function toOpenAiModelId(model: string | undefined | null): string {
  if (typeof model === 'string' && model.startsWith(OPENAI_DIRECT_PREFIX)) {
    return model.slice(OPENAI_DIRECT_PREFIX.length)
  }
  return typeof model === 'string' ? model : ''
}
