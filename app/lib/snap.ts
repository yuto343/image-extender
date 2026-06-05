'use client'

// ─────────────────────────────────────────────────────────────────────────────
// Snap library — the shared model behind the "Buildings" and "Objects" studios.
// Both generate N DIFFERENT items, each on its OWN 1024×1024 canvas (one call
// per item — never packed, which would shrink each too much once pixel-snapped),
// then pixel-snap and chroma-key each individually. Only the SUBJECT (building
// vs generic object) and the prompts/presets differ, so the whole pipeline is
// parameterised by a SnapKindConfig and driven by the useSnapStudio hook.
// ─────────────────────────────────────────────────────────────────────────────

/** Every item is generated at this square resolution, then pixel-snapped. */
export const SNAP_SIZE = 1024

export const SNAP_DEFAULT_COUNT = 4
export const SNAP_MIN_COUNT = 1
export const SNAP_MAX_COUNT = 12

// Render as clean pixel art whose logical pixels are ~4px blocks on the 1024
// canvas (see the snapMode prompt), so a FIXED pixel-size of 4 → a ~256px crisp
// result. A higher palette (24) keeps detail from flattening. (See the
// "mushed output" notes: auto-detect on a non-grid image collapses detail.)
export const SNAP_LOGICAL_PIXELS = 256
export const SNAP_DEFAULT_K_COLORS = 24
export const SNAP_MIN_K_COLORS = 2
export const SNAP_MAX_K_COLORS = 64

export const SNAP_DEFAULT_PIXEL_SIZE = 4 // 0 = auto-detect
export const SNAP_MIN_PIXEL_SIZE = 0
export const SNAP_MAX_PIXEL_SIZE = 64

// Moderate chroma key (same as props): deletes flat magenta cleanly without
// eating saturated colors. Applied AFTER pixel-snapping.
export const SNAP_CHROMA_KEY_OPTS = {
  castThreshold: 70,
  castSoftness: 30,
  despill: 1,
  despillGreenBoost: 0.5,
}

export interface SnapPreset {
  id: string
  label: string
  prompt: string
}

// A single generated item. `imageUrl` is null while its slot is still being
// generated / snapped (shows a spinner). `rawUrl` is the pre-snap render.
export interface SnapItem {
  id: string
  imageUrl: string | null
  generating: boolean
  rawUrl?: string | null
  /** One-word KIND the art director chose. Used for the "do not repeat" hint
   * and for ZIP file names. */
  name?: string
}

/** Everything that differs between the Buildings and Objects studios. */
export interface SnapKindConfig {
  /** Routing/labelling key. */
  kind: 'building' | 'object'
  /** Singular subject noun sent to the API and used in prompts/messages. */
  subject: string
  /** Plural form (for the art-director brief + UI). */
  subjectPlural: string
  /** One-line studio header blurb. */
  blurb: string
  /** Quick-start palette/world presets. */
  presets: SnapPreset[]
  /** ZIP file-name prefix + manifest type. */
  filePrefix: string
  manifestType: string
  /** Default art style for this studio's dropdown. */
  defaultArtStyle: string
}

export const BUILDING_PRESETS: SnapPreset[] = [
  {
    id: 'medieval',
    label: 'Medieval village',
    prompt:
      'Medieval fantasy village buildings — timber framing, stone foundations, thatched and shingled roofs, warm earthy browns, oak, slate grey, soft daylight',
  },
  {
    id: 'cyberpunk',
    label: 'Cyberpunk city',
    prompt:
      'Cyberpunk city buildings — dark steel and concrete, neon cyan and amber signage glow, layered grime, moody night palette kept clear of pink and red',
  },
  {
    id: 'desert',
    label: 'Desert town',
    prompt:
      'Arid desert town buildings — sun-baked adobe and sandstone, tan and ochre, flat clay roofs, muted teal doors, dry bright palette',
  },
  {
    id: 'japanese',
    label: 'Old Japan',
    prompt:
      'Traditional Japanese town buildings — dark timber, white plaster walls, curved tiled roofs, indigo noren, weathered wood, calm muted palette',
  },
  {
    id: 'snow',
    label: 'Snowy hamlet',
    prompt:
      'Snowy alpine hamlet buildings — snow-capped roofs, warm log walls, cool slate stone, pale ice-blue accents, cozy lit windows on a crisp winter palette',
  },
  {
    id: 'steampunk',
    label: 'Steampunk',
    prompt:
      'Steampunk industrial buildings — riveted brass and copper, soot-stained brick, iron pipes and gauges, warm amber lamplight, Victorian palette',
  },
]

export const OBJECT_PRESETS: SnapPreset[] = [
  {
    id: 'rpg-loot',
    label: 'RPG loot',
    prompt:
      'Fantasy RPG loot objects — potions, treasure chests, scrolls, gems, rings; rich saturated colors, gold and jewel tones, clean readable shapes',
  },
  {
    id: 'scifi',
    label: 'Sci-fi gadgets',
    prompt:
      'Sci-fi gadgets and devices — sleek metal casings, glowing cyan and amber panels, dark hulls, antennas, clean futuristic tech palette',
  },
  {
    id: 'nature',
    label: 'Nature objects',
    prompt:
      'Natural objects — rocks, logs, crystals, plants, mushrooms, shells; earthy greens and browns with cool mineral accents, organic shapes',
  },
  {
    id: 'tools',
    label: 'Tools & containers',
    prompt:
      'Tools and containers — hammers, lanterns, crates, barrels, sacks, pots; weathered wood and metal, muted earthy palette',
  },
  {
    id: 'food',
    label: 'Food & drink',
    prompt:
      'Food and drink objects — fruit, bread, jars, bottles, mugs; warm appetizing colors, clean rounded shapes',
  },
  {
    id: 'treasure',
    label: 'Treasure & gems',
    prompt:
      'Treasure objects — coins, jewels, crowns, chalices, gem clusters; gold and silver with jewel tones, shiny but kept clear of pink and red-magenta',
  },
]

export const BUILDING_CONFIG: SnapKindConfig = {
  kind: 'building',
  subject: 'building',
  subjectPlural: 'buildings',
  blurb:
    'Buildings mode — generate several different buildings from a style image and/or a text prompt. Each is painted on its own 1024×1024 canvas, pixel-snapped individually, and keyed to transparency.',
  presets: BUILDING_PRESETS,
  filePrefix: 'building',
  manifestType: 'building-set',
  defaultArtStyle: 'pixel-art',
}

export const OBJECT_CONFIG: SnapKindConfig = {
  kind: 'object',
  subject: 'object',
  subjectPlural: 'objects',
  blurb:
    'Objects mode — generate several different objects in a chosen style from a style image and/or a text prompt. Each is painted on its own 1024×1024 canvas, pixel-snapped individually, and keyed to transparency.',
  presets: OBJECT_PRESETS,
  filePrefix: 'object',
  manifestType: 'object-set',
  defaultArtStyle: 'pixel-art',
}

let __snapSeq = 0
/** Stable unique id for a snap item (React key + ZIP filename stem). */
export function nextSnapId(): string {
  __snapSeq += 1
  return `s${Date.now().toString(36)}_${__snapSeq}`
}

/** Slugify a name into a filesystem-safe stem. */
function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 40)
}

/**
 * Resolve descriptive, collision-free file names for a list of items, in order.
 * The art director's `name` becomes the stem (`tower.png`); repeats of the same
 * kind get a numeric suffix (`tower_02.png`); unnamed items fall back to
 * `<prefix>_NNN.png`.
 */
export function resolveSnapNames(
  items: Array<{ name?: string }>,
  prefix: string
): Array<{ name: string; file: string }> {
  const slugs = items.map((p) => (p.name ? slugifyName(p.name) : ''))
  const totals = new Map<string, number>()
  slugs.forEach((s) => {
    if (s) totals.set(s, (totals.get(s) ?? 0) + 1)
  })
  const seen = new Map<string, number>()
  return items.map((p, i) => {
    const slug = slugs[i]
    if (!slug) {
      return {
        name: `${prefix} ${i + 1}`,
        file: `${prefix}_${String(i + 1).padStart(3, '0')}.png`,
      }
    }
    const n = (seen.get(slug) ?? 0) + 1
    seen.set(slug, n)
    const suffix = (totals.get(slug) ?? 1) > 1 ? `_${String(n).padStart(2, '0')}` : ''
    return { name: (p.name as string).trim(), file: `${slug}${suffix}.png` }
  })
}
