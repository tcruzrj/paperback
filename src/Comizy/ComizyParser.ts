/* SPDX-License-Identifier: GPL-3.0-or-later */
import { load } from 'cheerio'

interface Named { name: string }
interface Comic extends Named { slug: string; cover: string }
interface Manga extends Comic {
    id: string
    cv?: number
    altNames: Named[]
    genres: { slug: string; name: string }[]
    authors: Named[]
    artists: Named[]
    status: string
    summary: string
    isAdult: boolean
}
export interface ChapterEntry extends Named {
    slug: string
    number: number
    updated_at?: string
}
export interface Listing {
    items: Comic[]
    pagination: { has_next: boolean; next_cursor?: string }
}

export function pageProps<T>(html: string): T {
    const data = load(html)('#__NEXT_DATA__').text()
    if (!data) throw new Error('Comizy: missing page data.')
    return JSON.parse(data).props.pageProps
}

export function mangaFromHtml(html: string): Manga {
    const manga = pageProps<{ initialManga?: Manga }>(html).initialManga
    if (!manga?.id || !manga.name) throw new Error('Comizy: manga details unavailable.')
    return manga
}

export function mangaDetails(manga: Manga) {
    return App.createSourceManga({
        id: manga.slug,
        mangaInfo: App.createMangaInfo({
            titles: [manga.name, ...(manga.altNames ?? []).map(n => n.name)],
            image: manga.cover,
            author: (manga.authors ?? []).map(n => n.name).join(', '),
            artist: (manga.artists ?? []).map(n => n.name).join(', '),
            desc: manga.summary,
            status: manga.status,
            hentai: manga.isAdult,
            tags: [App.createTagSection({
                id: 'genres', label: 'Genres',
                tags: (manga.genres ?? []).map(g => App.createTag({ id: g.slug, label: g.name })),
            })],
        }),
    })
}

export function chapters(entries: ChapterEntry[]) {
    return entries.map(entry => {
        // "number" is the reading order. For example, Chapter 1.1 has number 3.
        const label = entry.name.match(/chapter\s*([\d]+(?:\.\d+)?)/i)
        return App.createChapter({
            id: entry.slug,
            name: entry.name,
            chapNum: label ? Number(label[1]) : entry.number,
            sortingIndex: entry.number,
            time: entry.updated_at ? new Date(entry.updated_at) : undefined,
            langCode: '🇬🇧',
        })
    })
}

export function chapterPages(html: string): string[] {
    // O site trocou "images: string[]" por "pages: { url, width, height }[]" (dez/2026). Aceita os dois formatos.
    const chapter = pageProps<{ initialChapter?: { images?: string[]; pages?: ({ url?: string } | string)[] } }>(html).initialChapter
    const raw = chapter?.pages ?? chapter?.images ?? []
    const pages = raw.map(p => (typeof p === 'string' ? p : p?.url ?? '')).filter(Boolean)
    if (!pages.length || pages.some(url => !/^https?:\/\//i.test(url))) {
        throw new Error('Comizy: chapter images unavailable.')
    }
    return pages
}

export function listing(data: Listing, page: number, useCursor = false) {
    return App.createPagedResults({
        results: data.items.map(item => App.createPartialSourceManga({
            mangaId: item.slug, title: item.name, image: item.cover,
        })),
        metadata: data.pagination.has_next ? { page: page + 1, cursor: useCursor ? data.pagination.next_cursor : undefined } : undefined,
    })
}
