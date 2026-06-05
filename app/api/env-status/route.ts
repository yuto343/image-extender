import { NextResponse } from 'next/server'

// Reports WHICH provider keys are configured server-side via env vars, as
// booleans only — never the key values themselves. The client uses this to
// decide whether it can generate without a browser-entered (BYOK) key, so a
// key in `.env.local` "just works" without the first-run key modal.
export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET() {
  return NextResponse.json({
    openrouter: !!process.env.OPENROUTER_API_KEY,
    openai: !!process.env.OPENAI_API_KEY,
  })
}
