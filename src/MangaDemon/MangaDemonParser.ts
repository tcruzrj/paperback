/* SPDX-License-Identifier: GPL-3.0-or-later */
// Port para Paperback 0.8 dos parsers do MangaDemon (demonicscans.org).
// Seletores baseados na extensão 0.9 de samipmainali / Inkdex (GPL-3.0).

import type { Chapter, PartialSourceManga, SourceManga, Tag } from '@paperback/types'
import type { CheerioAPI } from 'cheerio'

export const DOMAIN = 'https://demonicscans.org'

const IMAGE_DOMAINS = ['mangareadon.org', 'demoniclibs.com', 'librarydm.com', 'demonicscans.org']
const IMAGE_EXT = ['.jpg', '.jpeg', '.png', '.webp', '.gif']

function absolute(url: string | undefined): string {
    if (!url) return ''
    const u = url.trim()
    if (u.startsWith('//')) return `https:${u}`
    if (u.startsWith('/')) return `${DOMAIN}${u}`
    return u
}

function safeDecode(s: string): string {
    try {
        return decodeURIComponent(s)
    } catch {
        return s
    }
}

export function mangaIdFromHref(href: string | undefined): string {
    if (!href) return ''
    let h = href.trim()
    if (h.startsWith('http')) {
        try {
            h = new URL(h).pathname
        } catch {
            /* ignore */
        }
    }
    const m = h.match(/\/manga\/([^/?#]+)/)
    return m && m[1] ? safeDecode(m[1]) : ''
}

function pushUnique(list: PartialSourceManga[], seen: Set<string>, item: PartialSourceManga): void {
    if (!item.mangaId || !item.title || seen.has(item.mangaId)) return
    seen.add(item.mangaId)
    list.push(item)
}

export function parseMostViewedToday($: CheerioAPI): PartialSourceManga[] {
    const items: PartialSourceManga[] = []
    const seen = new Set<string>()
    $('.owl-carousel#carousel .owl-element').each((_, el) => {
        const a = $(el).find('a').first()
        const views = a.find('h1 > div').text().replace(/[^0-9]/g, '')
        pushUnique(items, seen, App.createPartialSourceManga({
            mangaId: mangaIdFromHref(a.attr('href')),
            title: (a.attr('title') ?? '').trim(),
            image: absolute(a.find('img').attr('src')),
            subtitle: views ? `${Number(views).toLocaleString()} views` : undefined,
        }))
    })
    return items
}

export function parseUpdatesList($: CheerioAPI): { items: PartialSourceManga[]; hasNextPage: boolean } {
    const items: PartialSourceManga[] = []
    const seen = new Set<string>()
    $('.updates-element').each((_, el) => {
        const titleA = $(el).find('.updates-element-info h2 a').first()
        const topChapter = $(el).find('.chap-date').first().find('div').first().find('a').first().text().trim()
        pushUnique(items, seen, App.createPartialSourceManga({
            mangaId: mangaIdFromHref(titleA.attr('href')),
            title: (titleA.attr('title') ?? titleA.text()).trim(),
            image: absolute($(el).find('.thumb a img').attr('src')),
            subtitle: topChapter || undefined,
        }))
    })
    return { items, hasNextPage: items.length > 0 && hasNext($) }
}

export function parseQuickSearch($: CheerioAPI): PartialSourceManga[] {
    const items: PartialSourceManga[] = []
    const seen = new Set<string>()
    $('a[href^="/manga/"]').each((_, el) => {
        const a = $(el)
        const li = a.find('li')
        if (li.length === 0) return
        const title = li.find('.seach-right div').first().text().trim() || (a.attr('title') ?? '').trim()
        pushUnique(items, seen, App.createPartialSourceManga({
            mangaId: mangaIdFromHref(a.attr('href')),
            title,
            image: absolute(li.find('img').attr('src')),
        }))
    })
    return items
}

export function parseAdvancedSearch($: CheerioAPI): { items: PartialSourceManga[]; hasNextPage: boolean } {
    const items: PartialSourceManga[] = []
    const seen = new Set<string>()
    $('.advanced-element').each((_, el) => {
        const a = $(el).find('a[href^="/manga/"]').first()
        const title = (a.attr('title') ?? $(el).find('h1').first().text()).trim()
        pushUnique(items, seen, App.createPartialSourceManga({
            mangaId: mangaIdFromHref(a.attr('href')),
            title,
            image: absolute(a.find('img').attr('src')),
        }))
    })
    return { items, hasNextPage: items.length > 0 && hasNext($) }
}

function hasNext($: CheerioAPI): boolean {
    let found = false
    $('.pagination a').each((_, el) => {
        if (/next/i.test($(el).text().trim())) found = true
    })
    return found
}

export function parseGenres($: CheerioAPI): Tag[] {
    const tags: Tag[] = []
    $('input.genrespick[type="checkbox"][name="genres[]"]').each((_, el) => {
        const id = String($(el).val() ?? '').trim()
        const label = $(el).parent().text().replace(/^[\s\xa0]+/, '').trim()
        if (id && label) tags.push(App.createTag({ id, label }))
    })
    return tags
}

function statRow($: CheerioAPI, re: RegExp, pick: 'second' | 'last'): string {
    let value = ''
    $('#manga-info-stats .flex-row').each((_, el) => {
        const lis = $(el).find('li')
        if (re.test(lis.first().text().trim())) {
            value = (pick === 'second' ? lis.eq(1) : lis.last()).text().trim()
        }
    })
    return value
}

export function parseMangaDetails($: CheerioAPI, mangaId: string): SourceManga {
    const title = $('h1.big-fat-titles').first().text().trim()
    if (!title) throw new Error(`MangaDemon: página da obra "${mangaId}" não tem título (layout mudou ou bloqueio).`)

    const genres: Tag[] = []
    $('.genres-list li').each((_, el) => {
        const g = $(el).text().trim()
        if (g) genres.push(App.createTag({ id: g.toLowerCase().replace(/\s+/g, '-'), label: g }))
    })

    let author = statRow($, /author/i, 'second')
    if (!author || /updating/i.test(author)) author = 'Unknown'
    const statusRaw = statRow($, /status/i, 'last')
    const ratingRaw = statRow($, /rating/i, 'last').replace(/[^0-9.]/g, '')
    const rating = ratingRaw ? parseFloat(ratingRaw) / 100 : undefined

    let status = 'Unknown'
    if (/ongoing/i.test(statusRaw)) status = 'Ongoing'
    else if (/complete/i.test(statusRaw)) status = 'Completed'
    else if (statusRaw) status = statusRaw

    return App.createSourceManga({
        id: mangaId,
        mangaInfo: App.createMangaInfo({
            titles: [title],
            image: absolute($('#manga-page img').first().attr('src')),
            author,
            artist: author,
            desc: $('.white-font').first().text().trim() || 'No description available',
            status,
            rating,
            hentai: false,
            tags: genres.length ? [App.createTagSection({ id: 'genres', label: 'Genres', tags: genres })] : [],
        }),
    })
}

export function parseChapters($: CheerioAPI): Chapter[] {
    const chapters: Chapter[] = []
    const seen = new Set<string>()
    let links = $('#chapters-list li a.chplinks')
    if (links.length === 0) links = $('#chapters-list a, .chapters-list a.chplinks')

    const valid = links.filter((_, el) => {
        const href = $(el).attr('href') ?? ''
        return /chapter=/.test(href) || /\/chapter\//.test(href)
    })
    const total = valid.length

    valid.each((index, el) => {
        const a = $(el)
        const href = (a.attr('href') ?? '').trim()
        const id = href.startsWith('http') ? href.replace(DOMAIN, '') : href
        if (!id || seen.has(id)) return
        seen.add(id)

        const name = a.clone().children().remove().end().text().replace(/\s+/g, ' ').trim()
        const dateText = a.find('span').text().trim()
        const numMatch = href.match(/chapter=([\d.]+)/) ?? name.match(/chapter\s*([\d.]+)/i)
        const chapNum = numMatch && numMatch[1] ? parseFloat(numMatch[1]) : 0
        const time = dateText ? new Date(dateText) : undefined

        chapters.push(App.createChapter({
            id,
            chapNum: isNaN(chapNum) ? 0 : chapNum,
            name: name || `Chapter ${chapNum}`,
            langCode: '🇬🇧',
            time: time && !isNaN(time.getTime()) ? time : undefined,
            sortingIndex: total - index,
        }))
    })
    return chapters
}

export function parseChapterPages($: CheerioAPI): string[] {
    const pages: string[] = []
    $('img.imgholder').each((_, el) => {
        const src = absolute($(el).attr('data-src') ?? $(el).attr('src'))
        if (src) pages.push(src)
    })
    const unique = [...new Set(pages)].filter((src) => {
        const lower = src.toLowerCase()
        return IMAGE_EXT.some((e) => lower.includes(e)) && !/free_ads|logo|banner|advertisement/.test(lower)
    })
    const known = unique.filter((src) => IMAGE_DOMAINS.some((d) => src.toLowerCase().includes(d)))
    // Se o site trocar de CDN, não descarta todas as páginas
    return known.length > 0 ? known : unique
}
