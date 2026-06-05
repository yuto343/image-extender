'use client'

import { useRef, useState } from 'react'
import JSZip from 'jszip'
import { chromaKeyToAlpha } from '@/app/utils/imageProcessor'
import {
  SNAP_CHROMA_KEY_OPTS,
  SNAP_DEFAULT_COUNT,
  SNAP_DEFAULT_K_COLORS,
  SNAP_DEFAULT_PIXEL_SIZE,
  SNAP_MAX_COUNT,
  SNAP_SIZE,
  SnapItem,
  SnapKindConfig,
  nextSnapId,
  resolveSnapNames,
} from '@/app/lib/snap'

/** Cross-cutting dependencies the hook needs from the page shell. */
export interface SnapDeps {
  /** The API key to send for the currently-selected provider/model. */
  getActiveKey: () => string
  /** The selected model value (decides provider routing server-side). */
  model: string
  /** Shared scene direction (optional art-direction carried across modes). */
  sceneBrief: string
  debugMode: boolean
  setError: (msg: string | null) => void
  /** Called on a 401 so the shell can prompt for a key. */
  onUnauthorized: () => void
  /** Gate that re-opens the key prompt when no usable key is present. */
  ensureCanGenerate: () => boolean
}

/**
 * All the state + handlers for a "snap library" studio (Buildings / Objects).
 * Call once per kind. Faithfully mirrors the original buildings pipeline:
 * art-director brief → per-item generate → pixel-snap → chroma-key, plus
 * re-roll, in-place edit-to-new, delete, clear, style upload, and ZIP export.
 */
export function useSnapStudio(config: SnapKindConfig, deps: SnapDeps) {
  const [items, setItems] = useState<SnapItem[]>([])
  const [prompt, setPrompt] = useState('')
  const [refImage, setRefImage] = useState<string | null>(null)
  const [count, setCount] = useState(SNAP_DEFAULT_COUNT)
  const [kColors, setKColors] = useState(SNAP_DEFAULT_K_COLORS)
  const [pixelSize, setPixelSize] = useState(SNAP_DEFAULT_PIXEL_SIZE)
  const [artStyle, setArtStyle] = useState(config.defaultArtStyle)
  const [generating, setGenerating] = useState(false)
  const [progressMessage, setProgressMessage] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [editNotes, setEditNotes] = useState('')
  const stopRef = useRef(false)

  const { getActiveKey, model, sceneBrief, debugMode, setError, onUnauthorized, ensureCanGenerate } =
    deps

  /** Translate a prompt to English when it contains Japanese. */
  const translateIfJapanese = async (text: string): Promise<string> => {
    const t = text.trim()
    if (!t) return t
    if (!/[぀-ゟ゠-ヿ㐀-䶿一-鿿]/.test(t)) return t
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: t, apiKey: getActiveKey() || undefined, model }),
      })
      if (!res.ok) return t
      const data = await res.json()
      return typeof data.text === 'string' && data.text.trim() ? data.text.trim() : t
    } catch {
      return t
    }
  }

  /** Snap one raw image to a grid via the pixel-snapper CLI. */
  const pixelSnapImage = async (rawUrl: string): Promise<string> => {
    const res = await fetch('/api/pixelsnap', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        imageDataUrl: rawUrl,
        kColors,
        pixelSize: pixelSize > 0 ? pixelSize : undefined,
      }),
    })
    const data = await res.json()
    if (!res.ok) throw new Error(data.error || 'Pixel-snap failed')
    if (!data.imageUrl) throw new Error('Pixel-snapper returned no image')
    return data.imageUrl as string
  }

  /** Pixel-snap a raw render, then key flat magenta to transparency. */
  const postProcess = async (rawUrl: string): Promise<string> => {
    const snapped = await pixelSnapImage(rawUrl)
    return await chromaKeyToAlpha(snapped, SNAP_CHROMA_KEY_OPTS)
  }

  const categoriesOf = (list: SnapItem[]): string[] => {
    const seen = new Set<string>()
    for (const b of list) {
      const n = (b.name || '').trim().toLowerCase()
      if (n) seen.add(n)
    }
    return Array.from(seen)
  }

  /** Compose a magenta grid of up to 9 existing items as a style anchor for
   * cohesion when adding more (used only when no style image was uploaded). */
  const buildStyleAnchor = async (list: SnapItem[]): Promise<string | undefined> => {
    const all = list.filter((b) => b.imageUrl)
    if (all.length === 0) return undefined
    const CAP = 9
    const sample =
      all.length <= CAP
        ? all
        : Array.from({ length: CAP }, (_, i) => all[Math.floor((i * all.length) / CAP)])
    const cell = 256
    const cols = Math.min(3, sample.length)
    const rows = Math.ceil(sample.length / cols)
    const canvas = document.createElement('canvas')
    canvas.width = cols * cell
    canvas.height = rows * cell
    const ctx = canvas.getContext('2d')
    if (!ctx) return undefined
    ctx.fillStyle = '#FF00FF'
    ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.imageSmoothingEnabled = true
    ctx.imageSmoothingQuality = 'high'
    await Promise.all(
      sample.map(
        (b, i) =>
          new Promise<void>((resolve) => {
            const img = new Image()
            img.onload = () => {
              ctx.drawImage(img, (i % cols) * cell, Math.floor(i / cols) * cell, cell, cell)
              resolve()
            }
            img.onerror = () => resolve()
            img.src = b.imageUrl as string
          })
      )
    )
    return canvas.toDataURL('image/png')
  }

  /** CALL #1 — ask the art director for `n` distinct ideas. [] on failure. */
  const fetchIdeas = async (
    n: number,
    list: SnapItem[],
    hasStyleRef: boolean,
    promptText: string
  ): Promise<{ category: string; description: string }[]> => {
    try {
      const res = await fetch('/api/snap-brief', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          subject: config.subject,
          subjectPlural: config.subjectPlural,
          prompt: promptText || undefined,
          sceneBrief: sceneBrief.trim() ? sceneBrief.trim() : undefined,
          artStyle: artStyle !== 'none' ? artStyle : undefined,
          apiKey: getActiveKey() || undefined,
          model,
          count: n,
          existing: categoriesOf(list),
          hasStyleRef,
        }),
      })
      if (!res.ok) return []
      const data = await res.json()
      return Array.isArray(data.ideas) ? data.ideas : []
    } catch {
      return []
    }
  }

  /** Generate ONE item into slot `id` (generate → snap → key). */
  const generateOne = async (
    id: string,
    idea: { category?: string; description?: string } | undefined,
    styleRef: string | undefined,
    promptText: string
  ): Promise<void> => {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        prompt: promptText || `a ${config.subject}`,
        width: SNAP_SIZE,
        height: SNAP_SIZE,
        artStyle: artStyle !== 'none' ? artStyle : undefined,
        apiKey: getActiveKey() || undefined,
        model,
        snapMode: true,
        snapSubject: config.subject,
        snapDesc: idea?.description,
        snapRefImage: styleRef,
        sceneBrief: sceneBrief.trim() ? sceneBrief.trim() : undefined,
      }),
    })
    const data = await response.json()
    if (!response.ok) {
      if (response.status === 401) onUnauthorized()
      throw new Error(data.error || `Failed to generate ${config.subject}`)
    }
    if (!data.imageUrl) throw new Error('No image returned from API')
    const rawUrl = data.imageUrl as string
    const processed = await postProcess(rawUrl)
    setItems((prev) =>
      prev.map((b) =>
        b.id === id ? { ...b, imageUrl: processed, rawUrl, name: idea?.category, generating: false } : b
      )
    )
  }

  /** Generate `count` distinct items and append them. */
  const handleGenerate = async () => {
    if (generating) return
    if (!prompt.trim() && !refImage) {
      setError(`Describe the ${config.subjectPlural} or upload a style image first.`)
      return
    }
    if (!ensureCanGenerate()) return
    setError(null)
    stopRef.current = false
    setGenerating(true)
    const startedAt = Date.now()

    const existing = items.filter((b) => b.imageUrl)
    const n = Math.max(1, Math.min(SNAP_MAX_COUNT, Math.round(count)))
    const slotIds = Array.from({ length: n }, () => nextSnapId())
    const slotSet = new Set(slotIds)
    setItems((prev) => [
      ...prev,
      ...slotIds.map((id) => ({ id, imageUrl: null, generating: true })),
    ])

    const dropEmpty = () =>
      setItems((prev) => prev.filter((b) => !(slotSet.has(b.id) && !b.imageUrl)))

    try {
      const styleRef = refImage || (await buildStyleAnchor(existing)) || undefined

      setProgressMessage('Preparing prompt…')
      const englishPrompt = await translateIfJapanese(prompt)

      setProgressMessage('Art director planning…')
      const ideas = await fetchIdeas(n, existing, !!styleRef, englishPrompt)

      for (let i = 0; i < n; i++) {
        if (stopRef.current) break
        const id = slotIds[i]
        const idea = ideas[i]
        const elapsed = Math.floor((Date.now() - startedAt) / 1000)
        setProgressMessage(
          `${config.subject} ${i + 1}/${n}${idea?.category ? ` · ${idea.category}` : ''} · ${elapsed}s`
        )
        try {
          await generateOne(id, idea, styleRef, englishPrompt)
        } catch (err) {
          setItems((prev) => prev.filter((b) => b.id !== id))
          const msg = err instanceof Error ? err.message : `Failed to generate ${config.subject}`
          setError(msg)
          if (/binary not found/i.test(msg)) break
        }
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to generate ${config.subjectPlural}`)
    } finally {
      dropEmpty()
      setGenerating(false)
      setProgressMessage(null)
      const elapsed = Math.floor((Date.now() - startedAt) / 1000)
      if (debugMode) console.log(`🧱 ${config.subjectPlural} generated in ${elapsed}s`)
    }
  }

  const handleStop = () => {
    stopRef.current = true
  }

  /** Re-roll a single item in place. */
  const handleRegenerate = async (id: string) => {
    if (generating) return
    if (!prompt.trim() && !refImage) {
      setError(`Describe the ${config.subjectPlural} or upload a style image first.`)
      return
    }
    if (!ensureCanGenerate()) return
    setError(null)
    setItems((prev) => prev.map((b) => (b.id === id ? { ...b, generating: true } : b)))
    setProgressMessage(`Re-rolling ${config.subject}…`)
    try {
      const others = items.filter((b) => b.id !== id && b.imageUrl)
      const styleRef = refImage || (await buildStyleAnchor(others)) || undefined
      const englishPrompt = await translateIfJapanese(prompt)
      const ideas = await fetchIdeas(1, others, !!styleRef, englishPrompt)
      await generateOne(id, ideas[0], styleRef, englishPrompt)
    } catch (err) {
      setItems((prev) => prev.map((b) => (b.id === id ? { ...b, generating: false } : b)))
      setError(err instanceof Error ? err.message : `Failed to re-roll ${config.subject}`)
    } finally {
      setProgressMessage(null)
    }
  }

  const handleDelete = (id: string) => {
    setItems((prev) => prev.filter((b) => b.id !== id))
    setSelectedId((cur) => (cur === id ? null : cur))
  }

  const handleClearAll = () => {
    setItems([])
    setProgressMessage(null)
    setSelectedId(null)
    setEditNotes('')
    stopRef.current = false
  }

  const handleSelectForEdit = (id: string) => {
    setSelectedId((cur) => (cur === id ? null : id))
  }

  const handleCancelEdit = () => {
    setSelectedId(null)
    setEditNotes('')
  }

  /** Generate an edited version of the selected item from a free-text
   * instruction; the result is ADDED as a NEW item (original kept). */
  const handleGenerateEdit = async () => {
    if (generating) return
    const id = selectedId
    if (!id) return
    const target = items.find((b) => b.id === id && b.imageUrl)
    if (!target) {
      setError(`Select a generated ${config.subject} to edit.`)
      return
    }
    if (!editNotes.trim()) {
      setError('Describe the change to make (e.g. remove the antenna).')
      return
    }
    if (!ensureCanGenerate()) return
    setError(null)
    stopRef.current = false
    setGenerating(true)
    const newId = nextSnapId()
    setItems((prev) => [
      ...prev,
      { id: newId, imageUrl: null, generating: true, name: target.name },
    ])
    setProgressMessage(`Editing ${config.subject}…`)
    try {
      const base = (target.rawUrl || target.imageUrl) as string
      const englishNotes = await translateIfJapanese(editNotes)
      const englishPrompt = await translateIfJapanese(prompt)
      const response = await fetch('/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: englishPrompt || `a ${config.subject}`,
          width: SNAP_SIZE,
          height: SNAP_SIZE,
          artStyle: artStyle !== 'none' ? artStyle : undefined,
          apiKey: getActiveKey() || undefined,
          model,
          snapMode: true,
          snapSubject: config.subject,
          snapReviseImage: base,
          snapReviseNotes: englishNotes,
          sceneBrief: sceneBrief.trim() ? sceneBrief.trim() : undefined,
        }),
      })
      const data = await response.json()
      if (!response.ok) {
        if (response.status === 401) onUnauthorized()
        throw new Error(data.error || `Failed to edit ${config.subject}`)
      }
      if (!data.imageUrl) throw new Error('No image returned from API')
      if (stopRef.current) {
        setItems((prev) => prev.filter((b) => b.id !== newId))
        return
      }
      setProgressMessage('Pixel-snapping…')
      const rawUrl = data.imageUrl as string
      const processed = await postProcess(rawUrl)
      setItems((prev) =>
        prev.map((b) => (b.id === newId ? { ...b, imageUrl: processed, rawUrl, generating: false } : b))
      )
      setEditNotes('')
      setSelectedId(null)
    } catch (err) {
      setItems((prev) => prev.filter((b) => b.id !== newId))
      setError(err instanceof Error ? err.message : `Failed to edit ${config.subject}`)
    } finally {
      setGenerating(false)
      setProgressMessage(null)
    }
  }

  const handleUploadStyle = (file: File) => {
    if (!file.type.startsWith('image/')) {
      setError('Please choose an image file for the style reference.')
      return
    }
    const reader = new FileReader()
    reader.onload = () => {
      if (typeof reader.result === 'string') setRefImage(reader.result)
    }
    reader.onerror = () => setError('Failed to read the style image.')
    reader.readAsDataURL(file)
  }

  const handleRemoveStyle = () => setRefImage(null)

  const handleDownloadZip = async () => {
    try {
      const populated = items.filter((b) => b.imageUrl)
      if (populated.length === 0) {
        setError(`Generate at least one ${config.subject} before exporting the ZIP.`)
        return
      }
      const zip = new JSZip()
      const names = resolveSnapNames(populated, config.filePrefix)
      populated.forEach((b, i) => {
        const base64 = (b.imageUrl as string).split(',')[1]
        if (base64) zip.file(names[i].file, base64, { base64: true })
      })
      const manifest = {
        type: config.manifestType,
        generator: `AI Image Extender — ${config.subjectPlural}`,
        prompt,
        sceneBrief,
        pixelSnap: { kColors, pixelSize: pixelSize > 0 ? pixelSize : 'auto' },
        count: populated.length,
        items: populated.map((b, i) => ({ id: b.id, name: names[i].name, file: names[i].file })),
      }
      zip.file('manifest.json', JSON.stringify(manifest, null, 2))

      const blob = await zip.generateAsync({ type: 'blob' })
      const baseName = (prompt.trim().slice(0, 24) || config.subjectPlural).replace(
        /[^a-z0-9]+/gi,
        '_'
      )
      const url = URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = `${baseName}_${config.subjectPlural}.zip`
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      URL.revokeObjectURL(url)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to export ZIP')
    }
  }

  return {
    config,
    items,
    prompt,
    setPrompt,
    artStyle,
    setArtStyle,
    count,
    setCount,
    kColors,
    setKColors,
    pixelSize,
    setPixelSize,
    styleRef: refImage,
    generating,
    progressMessage,
    selectedId,
    editNotes,
    setEditNotes,
    handleGenerate,
    handleStop,
    handleRegenerate,
    handleDelete,
    handleClearAll,
    handleSelectForEdit,
    handleCancelEdit,
    handleGenerateEdit,
    handleUploadStyle,
    handleRemoveStyle,
    handleDownloadZip,
  }
}

export type SnapStudioState = ReturnType<typeof useSnapStudio>
