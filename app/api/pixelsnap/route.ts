import { NextRequest, NextResponse } from 'next/server'
import { execFile } from 'child_process'
import { promisify } from 'util'
import { mkdtemp, writeFile, readFile, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'

// Pixel-snapper bridge — runs the local spritefusion-pixel-snapper Rust CLI on a
// single image so AI-generated "fake pixel art" gets snapped to a clean grid and
// a quantized palette. The web app calls this for every generated building.
//
// This shells out to a PREBUILT local binary (the OSS repo's
// target/release/spritefusion-pixel-snapper). Override the path with the
// PIXELSNAP_BIN env var. This is a LOCAL-only integration: a hosted deploy
// without the binary will return an error here.
export const runtime = 'nodejs'

const execFileAsync = promisify(execFile)

const DEFAULT_BIN =
  '/Users/yuto/oss/spritefusion-pixel-snapper/target/release/spritefusion-pixel-snapper'

export async function POST(request: NextRequest) {
  let workdir: string | null = null
  try {
    const { imageDataUrl, kColors, pixelSize } = await request.json()

    if (
      typeof imageDataUrl !== 'string' ||
      !imageDataUrl.startsWith('data:image/')
    ) {
      return NextResponse.json(
        { error: 'Missing or invalid imageDataUrl' },
        { status: 400 }
      )
    }

    const base64 = imageDataUrl.split(',')[1] || ''
    if (!base64) {
      return NextResponse.json({ error: 'Empty image payload' }, { status: 400 })
    }

    const bin = process.env.PIXELSNAP_BIN || DEFAULT_BIN

    workdir = await mkdtemp(join(tmpdir(), 'pixelsnap-'))
    const inputPath = join(workdir, 'in.png')
    const outputPath = join(workdir, 'out.png')
    await writeFile(inputPath, Buffer.from(base64, 'base64'))

    // CLI arg order (see src/main.rs parse_args): input output [k_colors]
    // [--pixel-size N]. k_colors is a bare positional integer; pixel size is a
    // flag. Only pass them when the caller asked for non-default values.
    const args: string[] = [inputPath, outputPath]
    const k = Number(kColors)
    if (Number.isFinite(k) && k > 0) {
      args.push(String(Math.round(k)))
    }
    const px = Number(pixelSize)
    if (Number.isFinite(px) && px > 0) {
      args.push('--pixel-size', String(px))
    }

    try {
      await execFileAsync(bin, args, {
        timeout: 120_000,
        maxBuffer: 16 * 1024 * 1024,
      })
    } catch (err: any) {
      // ENOENT → binary not found at the configured path.
      const msg =
        err?.code === 'ENOENT'
          ? `Pixel-snapper binary not found at "${bin}". Set PIXELSNAP_BIN to its path.`
          : err?.stderr?.toString?.().slice(0, 500) ||
            (err instanceof Error ? err.message : 'Pixel-snapper failed')
      return NextResponse.json({ error: msg }, { status: 500 })
    }

    const outBytes = await readFile(outputPath)
    const imageUrl = `data:image/png;base64,${outBytes.toString('base64')}`
    return NextResponse.json({ imageUrl })
  } catch (error) {
    console.error('Error in pixelsnap route:', error)
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Internal server error' },
      { status: 500 }
    )
  } finally {
    if (workdir) {
      rm(workdir, { recursive: true, force: true }).catch(() => {})
    }
  }
}
