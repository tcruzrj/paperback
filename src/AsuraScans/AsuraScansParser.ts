/* SPDX-License-Identifier: GPL-3.0-or-later */
// Formato da API e das páginas baseado na extensão 0.9 (nicartjay / keiyoushi).
import { Chapter, PartialSourceManga, SourceManga } from '@paperback/types'
import { load } from 'cheerio'

export const DOMAIN = 'https://asurascans.com'

export interface Series {
    slug: string
    title: string
    alt_titles?: string[] | null
    description?: string
    cover?: string
    status?: string
    author?: string
    artist?: string
    rating?: number
    public_url?: string
    genres?: { name: string; slug: string }[] | null
    latest_chapters?: { number: number }[] | null
}

export interface ChapterEntry {
    number: number
    title?: string
    is_premium?: boolean
    early_access_until?: string | null
    published_at?: string
    created_at?: string
}

interface Page { url?: string; tiles?: number[] | null }

/** IDs antigos (asuracomic.net) terminam com 8 caracteres hex que mudam; a API usa o slug sem eles. */
export function cleanSlug(mangaId: string): string {
    const slug = mangaId.replace(/\/+$/, '').split('/').pop() ?? mangaId
    return slug.replace(/-[0-9a-f]{8}$/, '')
}

export function parseList(items: Series[]): PartialSourceManga[] {
    return items.filter(m => m.slug && m.title).map(m => {
        const latest = m.latest_chapters?.[0]?.number
        return App.createPartialSourceManga({
            mangaId: m.slug,
            title: m.title,
            image: m.cover ?? '',
            subtitle: latest !== undefined ? `Chapter ${latest}` : undefined,
        })
    })
}

export function parseDetails(mangaId: string, m: Series): SourceManga {
    const status = m.status ?? ''
    return App.createSourceManga({
        id: mangaId,
        mangaInfo: App.createMangaInfo({
            titles: [m.title, ...(m.alt_titles ?? [])],
            image: m.cover ?? '',
            author: m.author || 'Unknown',
            artist: m.artist || 'Unknown',
            desc: load(m.description ?? '').root().text().trim(),
            status: status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown',
            tags: [App.createTagSection({
                id: 'genres', label: 'Genres',
                tags: (m.genres ?? []).map(g => App.createTag({ id: g.slug, label: g.name })),
            })],
        }),
    })
}

function isLocked(c: ChapterEntry): boolean {
    return c.is_premium === true || (!!c.early_access_until && Date.parse(c.early_access_until) > Date.now())
}

/** Capítulos pagos/antecipados ficam de fora até o site liberar. */
export function parseChapters(entries: ChapterEntry[]): Chapter[] {
    return entries.filter(c => !isLocked(c)).map(c => {
        const time = new Date(c.published_at ?? c.created_at ?? '')
        return App.createChapter({
            id: String(c.number),
            chapNum: c.number,
            name: c.title || `Chapter ${c.number}`,
            langCode: '🇬🇧',
            time: isNaN(time.getTime()) ? undefined : time,
            sortingIndex: c.number,
        })
    })
}

// O Astro serializa valores como [tipo, valor]; [tipo] sozinho é nulo.
function unwrap(el: any): any {
    if (Array.isArray(el)) {
        if (el.length === 1 && Number.isInteger(el[0])) return null
        if (el.length === 2 && Number.isInteger(el[0])) return unwrap(el[1])
        return el.map(unwrap)
    }
    if (el && typeof el === 'object') {
        return Object.fromEntries(Object.entries(el).map(([k, v]) => [k, unwrap(v)]))
    }
    return el
}

export function parsePages(html: string): string[] {
    const $ = load(html)
    for (const el of $('[props*="pages"]').toArray()) {
        let pages: Page[] | undefined
        try {
            pages = unwrap(JSON.parse($(el).attr('props') ?? '')).pages
        } catch {
            continue
        }
        if (!Array.isArray(pages) || pages.length === 0) continue
        if (pages.some(p => p.tiles?.length)) {
            throw new Error('AsuraScans: este capítulo vem com as imagens embaralhadas pelo site, e o Paperback 0.8 não consegue montá-las.')
        }
        const urls = pages.map(p => p.url ?? '').filter(Boolean)
        if (urls.length > 0) return urls
    }
    throw new Error('AsuraScans: nenhuma página encontrada neste capítulo.')
}
