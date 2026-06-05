'use client'

import { useRef, useState } from 'react'
import { Icons } from '@/app/components/icons'
import { ART_STYLE_GROUPS } from '@/app/lib/artStyles'
import {
  SNAP_MAX_COUNT,
  SNAP_MAX_K_COLORS,
  SNAP_MAX_PIXEL_SIZE,
  SNAP_MIN_COUNT,
  SNAP_MIN_K_COLORS,
  SNAP_MIN_PIXEL_SIZE,
  SnapItem,
} from '@/app/lib/snap'
import type { SnapStudioState } from '@/app/hooks/useSnapStudio'

/**
 * Open an image in a new browser tab for full-size inspection. Data URLs are
 * converted to a Blob object URL first (Chrome blocks top-level navigation to
 * `data:` URLs); http(s) URLs are opened directly.
 */
function openImageInNewTab(src: string) {
  if (!src) return
  if (!src.startsWith('data:')) {
    window.open(src, '_blank', 'noopener,noreferrer')
    return
  }
  try {
    const [meta, b64] = src.split(',')
    const mime = /data:(.*?)(;|$)/.exec(meta)?.[1] || 'image/png'
    const bin = atob(b64)
    const bytes = new Uint8Array(bin.length)
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }))
    window.open(url, '_blank', 'noopener,noreferrer')
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
  } catch {
    window.open(src, '_blank', 'noopener,noreferrer')
  }
}

function SnapItemCell({
  item,
  index,
  subject,
  onRegenerate,
  onDelete,
  onSelectForEdit,
  selected,
  busy,
}: {
  item: SnapItem
  index: number
  subject: string
  onRegenerate: () => void
  onDelete: () => void
  onSelectForEdit: () => void
  selected: boolean
  busy: boolean
}) {
  return (
    <div
      className="group relative checker overflow-hidden rounded-[var(--radius-md)] anim-fade"
      style={{
        border: `1px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
        outline: selected ? '2px solid var(--accent)' : 'none',
        outlineOffset: selected ? '1px' : 0,
        aspectRatio: '1 / 1',
      }}
    >
      {item.imageUrl ? (
        <img
          src={item.imageUrl}
          alt={`${subject} ${index + 1}`}
          draggable={false}
          onClick={(e) => {
            const target =
              e.shiftKey && item.rawUrl ? item.rawUrl : (item.imageUrl as string)
            openImageInNewTab(target)
          }}
          className="block h-full w-full"
          style={{ objectFit: 'contain', imageRendering: 'pixelated', cursor: 'zoom-in' }}
          title="Click to open full size in a new tab · Shift+click for the pre-snap original"
        />
      ) : (
        <div
          className="flex h-full w-full items-center justify-center"
          style={{
            background:
              'repeating-linear-gradient(45deg, transparent 0 6px, rgba(255,255,255,0.025) 6px 12px)',
          }}
        />
      )}

      {item.generating && (
        <div
          className="absolute inset-0 flex items-center justify-center"
          style={{ background: 'rgba(0,0,0,0.55)' }}
        >
          <Icons.Spinner size={18} className="text-[color:var(--accent)]" />
        </div>
      )}

      <div
        className="pointer-events-none absolute left-1 top-1 rounded px-1 py-px font-mono text-[9px]"
        style={{
          background: 'rgba(0,0,0,0.45)',
          color: 'var(--text-secondary)',
          backdropFilter: 'blur(4px)',
        }}
      >
        {index + 1}
      </div>

      {item.imageUrl && !item.generating && (
        <div className="absolute right-1 top-1 flex gap-1 opacity-0 transition-opacity group-hover:opacity-100">
          {item.rawUrl && (
            <button
              onClick={() => openImageInNewTab(item.rawUrl as string)}
              className="inline-flex h-6 w-6 items-center justify-center rounded-full"
              style={{
                background: 'rgba(0,0,0,0.6)',
                color: 'var(--text-secondary)',
                backdropFilter: 'blur(4px)',
              }}
              title="View the pre-snap original (before pixel-snapping) in a new tab"
            >
              <Icons.Eye size={11} />
            </button>
          )}
          <button
            onClick={onSelectForEdit}
            disabled={busy}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full"
            style={{
              background: selected ? 'var(--accent)' : 'rgba(0,0,0,0.6)',
              color: selected ? '#1a1404' : 'var(--accent)',
              backdropFilter: 'blur(4px)',
            }}
            title={`Edit this ${subject} with a prompt (e.g. remove the antenna)`}
          >
            <Icons.Pencil size={11} />
          </button>
          <button
            onClick={onRegenerate}
            disabled={busy}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full"
            style={{
              background: 'rgba(0,0,0,0.6)',
              color: 'var(--accent)',
              backdropFilter: 'blur(4px)',
            }}
            title={`Re-roll this ${subject} — a new one matched to the rest of the set`}
          >
            <Icons.Sparkle size={11} />
          </button>
          <button
            onClick={onDelete}
            disabled={busy}
            className="inline-flex h-6 w-6 items-center justify-center rounded-full"
            style={{
              background: 'rgba(0,0,0,0.6)',
              color: 'var(--danger, #ff6b6b)',
              backdropFilter: 'blur(4px)',
            }}
            title={`Delete this ${subject} from the set`}
          >
            <Icons.Trash size={11} />
          </button>
        </div>
      )}
    </div>
  )
}

// ─────────────────────────────────────────────────────────────────────────────
// SnapStudio — shared UI for the Buildings and Objects studios. Generate N
// different items (style image and/or prompt), pixel-snap each individually,
// show them on transparency, edit/re-roll/delete, export ZIP. All state +
// handlers come from the useSnapStudio hook passed as `studio`.
// ─────────────────────────────────────────────────────────────────────────────

export function SnapStudio({ studio }: { studio: SnapStudioState }) {
  const {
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
    styleRef,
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
  } = studio

  const fileRef = useRef<HTMLInputElement>(null)
  const [styleDrag, setStyleDrag] = useState(false)
  const filledCount = items.filter((b) => b.imageUrl).length
  const hasAny = filledCount > 0
  const canGenerate = (!!prompt.trim() || !!styleRef) && !generating
  const selected = items.find((b) => b.id === selectedId && b.imageUrl) || null
  const subject = config.subject

  return (
    <div className="flex flex-1 flex-col gap-3 px-4 pb-4 pt-3 sm:px-6">
      <div className="flex items-center justify-center gap-2 text-center text-[12px]">
        <Icons.Building size={14} className="text-[color:var(--accent)]" />
        <span style={{ color: 'var(--text-secondary)' }}>{config.blurb}</span>
      </div>

      {/* Action bar */}
      <div className="flex flex-wrap items-center justify-center gap-2">
        {generating ? (
          <button onClick={handleStop} className="btn btn-danger" title="Stop the current generation">
            <Icons.Stop size={14} />
            Stop
          </button>
        ) : (
          <button
            onClick={handleGenerate}
            disabled={!canGenerate}
            className="btn btn-primary"
            title={
              canGenerate
                ? `Generate ${count} ${subject}${count === 1 ? '' : 's'}`
                : 'Add a description or a style image first'
            }
          >
            <Icons.Plus size={14} />
            {hasAny
              ? `Add ${count} more`
              : `Generate ${count} ${subject}${count === 1 ? '' : 's'}`}
          </button>
        )}
        <button
          onClick={handleDownloadZip}
          disabled={!hasAny || generating}
          className="btn btn-secondary"
          title="Export individual transparent PNGs + manifest as a ZIP"
        >
          <Icons.Download size={14} />
          ZIP
        </button>
        <button
          onClick={handleClearAll}
          disabled={!hasAny || generating}
          className="btn btn-ghost"
          title={`Clear all ${config.subjectPlural} and start over`}
        >
          <Icons.Trash size={14} />
          Clear
        </button>
        <div
          className="rounded-full border px-2.5 py-1 font-mono text-[11px]"
          style={{
            borderColor: 'var(--border)',
            background: 'var(--bg-elev)',
            color: hasAny ? 'var(--text-secondary)' : 'var(--text-muted)',
          }}
        >
          {filledCount} {filledCount === 1 ? subject : config.subjectPlural}
          {progressMessage ? ` · ${progressMessage}` : ''}
        </div>
      </div>

      {/* Gallery */}
      <div className="flex flex-col gap-2">
        <div
          className="text-[11px] font-medium uppercase tracking-wider"
          style={{ color: 'var(--text-muted)' }}
        >
          {config.subjectPlural}
        </div>
        {items.length === 0 ? (
          <div
            className="mx-auto flex w-full max-w-3xl items-center justify-center rounded-[var(--radius-lg)] px-6 py-12 text-center text-[12px]"
            style={{
              border: '1px dashed var(--border)',
              color: 'var(--text-muted)',
              background:
                'repeating-linear-gradient(45deg, transparent 0 8px, rgba(255,255,255,0.015) 8px 16px)',
            }}
          >
            Describe the style (or upload a style image), set how many {config.subjectPlural}{' '}
            to make, and press “Generate”.
          </div>
        ) : (
          <div
            className="mx-auto grid w-full max-w-4xl"
            style={{
              gridTemplateColumns: `repeat(auto-fill, minmax(140px, 1fr))`,
              gap: '6px',
            }}
          >
            {items.map((item, i) => (
              <SnapItemCell
                key={item.id}
                item={item}
                index={i}
                subject={subject}
                onRegenerate={() => handleRegenerate(item.id)}
                onDelete={() => handleDelete(item.id)}
                onSelectForEdit={() => handleSelectForEdit(item.id)}
                selected={item.id === selectedId}
                busy={generating}
              />
            ))}
          </div>
        )}
      </div>

      {/* Bottom command rail */}
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-2">
        {/* Edit selected item */}
        {selected && (
          <div
            className="flex flex-col gap-2 rounded-[var(--radius-lg)] p-3"
            style={{
              background: 'var(--bg-elev)',
              border: '1px solid var(--accent-border, var(--accent))',
              boxShadow: '0 8px 24px -8px rgba(0,0,0,0.5)',
            }}
          >
            <div className="flex items-center justify-between gap-2">
              <label
                className="flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-wider"
                style={{ color: 'var(--accent)' }}
              >
                <Icons.Pencil size={12} />
                Edit selected {subject}
              </label>
              <button
                onClick={handleCancelEdit}
                disabled={generating}
                className="btn btn-ghost btn-sm"
                title="Deselect / cancel editing"
              >
                <Icons.X size={12} />
                Cancel
              </button>
            </div>
            <div className="flex items-stretch gap-2">
              <img
                src={selected.imageUrl as string}
                alt={`Selected ${subject}`}
                className="checker h-10 w-10 shrink-0 rounded object-contain"
                style={{ border: '1px solid var(--border)', imageRendering: 'pixelated' }}
              />
              <input
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                disabled={generating}
                onKeyDown={(e) => {
                  if (
                    e.key === 'Enter' &&
                    (e.metaKey || e.ctrlKey) &&
                    editNotes.trim() &&
                    !generating
                  ) {
                    e.preventDefault()
                    handleGenerateEdit()
                  }
                }}
                placeholder="Describe the change — e.g. remove the antenna, add a chimney (⌘/Ctrl+Enter)"
                className="flex-1 rounded-[var(--radius-sm)] bg-transparent px-3 py-2 text-[13px] focus:outline-none"
                style={{ border: '1px solid var(--border)', color: 'var(--text)' }}
              />
              <button
                onClick={handleGenerateEdit}
                disabled={generating || !editNotes.trim()}
                className="btn btn-primary"
                title={`Generate an edited version of this ${subject}`}
              >
                <Icons.Sparkle size={14} />
                Apply edit
              </button>
            </div>
            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
              The edited version is added as a NEW {subject} (the original is
              kept). Only the requested change is applied, then it&apos;s
              re-snapped &amp; keyed.
            </div>
          </div>
        )}

        {/* Style image + counts + snapper controls */}
        <div
          className="grid grid-cols-1 gap-3 rounded-[var(--radius-lg)] p-3 sm:grid-cols-2"
          style={{
            background: 'var(--bg-elev)',
            border: '1px solid var(--border-strong)',
            boxShadow: '0 8px 24px -8px rgba(0,0,0,0.5)',
          }}
        >
          {/* Style reference image — click or drag & drop */}
          <div className="flex flex-col gap-1.5">
            <label
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Style reference (optional)
            </label>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) handleUploadStyle(f)
                e.target.value = ''
              }}
            />
            <div
              onDragOver={(e) => {
                if (generating) return
                e.preventDefault()
                setStyleDrag(true)
              }}
              onDragLeave={() => setStyleDrag(false)}
              onDrop={(e) => {
                e.preventDefault()
                setStyleDrag(false)
                if (generating) return
                const f = e.dataTransfer.files?.[0]
                if (f && f.type.startsWith('image/')) handleUploadStyle(f)
              }}
              className="rounded-[var(--radius-sm)] transition-colors"
              style={
                styleDrag
                  ? { outline: '1.5px dashed var(--accent)', background: 'var(--accent-bg)' }
                  : undefined
              }
            >
              {styleRef ? (
                <div className="flex items-center gap-2">
                  <img
                    src={styleRef}
                    alt="Style reference"
                    className="h-12 w-12 rounded object-cover"
                    style={{ border: '1px solid var(--border)' }}
                  />
                  <button
                    onClick={() => fileRef.current?.click()}
                    disabled={generating}
                    className="btn btn-ghost btn-sm"
                    title="Replace the style image (or drag a new one here)"
                  >
                    Replace
                  </button>
                  <button
                    onClick={handleRemoveStyle}
                    disabled={generating}
                    className="btn btn-ghost btn-sm"
                    title="Remove the style image"
                  >
                    <Icons.Trash size={12} />
                  </button>
                </div>
              ) : (
                <button
                  onClick={() => fileRef.current?.click()}
                  disabled={generating}
                  className="btn btn-secondary w-full justify-start"
                  title="Upload an image whose style the items should match"
                >
                  <Icons.Upload size={14} />
                  {styleDrag ? 'Drop image to upload' : 'Upload or drag an image'}
                </button>
              )}
            </div>
          </div>

          {/* Count */}
          <div className="flex flex-col gap-1.5">
            <label
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              How many · {count}
            </label>
            <input
              type="range"
              min={SNAP_MIN_COUNT}
              max={SNAP_MAX_COUNT}
              step={1}
              value={count}
              disabled={generating}
              onChange={(e) => setCount(Number(e.target.value))}
              className="w-full"
            />
          </div>

          {/* Pixel-snap: palette colors */}
          <div className="flex flex-col gap-1.5">
            <label
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Palette colors (k) · {kColors}
            </label>
            <input
              type="range"
              min={SNAP_MIN_K_COLORS}
              max={SNAP_MAX_K_COLORS}
              step={1}
              value={kColors}
              disabled={generating}
              onChange={(e) => setKColors(Number(e.target.value))}
              className="w-full"
            />
          </div>

          {/* Pixel-snap: pixel size override */}
          <div className="flex flex-col gap-1.5">
            <label
              className="text-[11px] font-medium uppercase tracking-wider"
              style={{ color: 'var(--text-muted)' }}
            >
              Pixel size · {pixelSize === 0 ? 'auto' : pixelSize}
            </label>
            <input
              type="range"
              min={SNAP_MIN_PIXEL_SIZE}
              max={SNAP_MAX_PIXEL_SIZE}
              step={1}
              value={pixelSize}
              disabled={generating}
              onChange={(e) => setPixelSize(Number(e.target.value))}
              className="w-full"
            />
          </div>
        </div>

        {/* Quick start presets */}
        <div className="flex flex-col gap-1.5">
          <label
            className="text-[11px] font-medium uppercase tracking-wider"
            style={{ color: 'var(--text-muted)' }}
          >
            Quick start
          </label>
          <div className="flex flex-wrap gap-1.5">
            {config.presets.map((preset) => {
              const active = prompt.trim() === preset.prompt
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => setPrompt(preset.prompt)}
                  disabled={generating}
                  className="rounded-full px-2.5 py-1 text-[11px] font-medium transition-colors"
                  style={{
                    border: `1px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    background: active ? 'var(--accent-bg)' : 'var(--bg-elev)',
                    color: active ? 'var(--accent)' : 'var(--text-secondary)',
                    cursor: generating ? 'not-allowed' : 'pointer',
                    opacity: generating ? 0.5 : 1,
                  }}
                  title={preset.prompt}
                >
                  {preset.label}
                </button>
              )
            })}
          </div>
        </div>

        {/* Prompt + art style */}
        <div
          className="flex w-full items-stretch gap-2 rounded-[var(--radius-lg)] p-1.5"
          style={{
            background: 'var(--bg-elev)',
            border: '1px solid var(--border-strong)',
            boxShadow: '0 12px 32px -12px rgba(0,0,0,0.6)',
          }}
        >
          <input
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            disabled={generating}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && canGenerate) {
                e.preventDefault()
                handleGenerate()
              }
            }}
            placeholder={`Describe the ${subject} style — or upload a style image above (⌘/Ctrl+Enter to generate)`}
            className="flex-1 bg-transparent px-3 py-2.5 text-[14px] focus:outline-none"
            style={{ color: 'var(--text)' }}
          />
          <div className="hidden items-center sm:flex" style={{ borderLeft: '1px solid var(--border)' }}>
            <select
              value={artStyle}
              onChange={(e) => setArtStyle(e.target.value)}
              disabled={generating}
              className="select-styled cursor-pointer border-0 bg-transparent py-2 pl-3 pr-7 text-[13px] focus:outline-none"
              style={{ color: 'var(--text-secondary)' }}
              title={`Art style for the ${config.subjectPlural}`}
            >
              {ART_STYLE_GROUPS.map((group) =>
                group.options.length === 1 && group.label === 'Match original' ? (
                  <option key={group.options[0].value} value={group.options[0].value}>
                    {group.options[0].label}
                  </option>
                ) : (
                  <optgroup key={group.label} label={group.label}>
                    {group.options.map((o) => (
                      <option key={o.value} value={o.value}>
                        {o.label}
                      </option>
                    ))}
                  </optgroup>
                )
              )}
            </select>
          </div>
        </div>
      </div>
    </div>
  )
}
