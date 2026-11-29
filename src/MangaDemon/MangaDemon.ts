/* SPDX-License-Identifier: GPL-3.0-or-later */
// MangaDemon (demonicscans.org) para Paperback 0.8 — com bypass de Cloudflare.

import {
    Chapter,
    ChapterDetails,
    ChapterProviding,
    CloudflareBypassRequestProviding,
    ContentRating,
    HomePageSectionsProviding,
    HomeSection,
    HomeSectionType,
    MangaProviding,
    PagedResults,
    PartialSourceManga,
    Request,
    Response,
    SearchRequest,
    SearchResultsProviding,
    SourceInfo,
    SourceIntents,
    SourceManga,
    TagSection,
} from '@paperback/types'
import { load, CheerioAPI } from 'cheerio'

import {
    DOMAIN,
    parseAdvancedSearch,
    parseChapterPages,
    parseChapters,
    parseGenres,
    parseMangaDetails,
    parseMostViewedToday,
    parseQuickSearch,
    parseUpdatesList,
} from './MangaDemonParser'

export const MangaDemonInfo: SourceInfo = {
    version: '2.0.0',
    name: 'MangaDemon',
    icon: 'icon.png',
    author: 'Thiago (port 0.8)',
    authorWebsite: DOMAIN,
    description: 'MangaDemon / DemonicScans (demonicscans.org) com suporte a bypass de Cloudflare.',
    contentRating: ContentRating.MATURE,
    websiteBaseURL: DOMAIN,
    sourceTags: [],
    intents:
        SourceIntents.MANGA_CHAPTERS |
        SourceIntents.HOMEPAGE_SECTIONS |
        SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
}

const CF_HTML_RE =
    /cdn-cgi\/challenge-platform|cf-browser-verification|cf-challenge|cf_chl_|just a moment\.\.\.|attention required!\s*\|\s*cloudflare|enable javascript and cookies to continue|cf-error-details/i

function headerOf(res: Response, name: string): string {
    const h = (res.headers ?? {}) as Record<string, unknown>
    const key = Object.keys(h).find((k) => k.toLowerCase() === name)
    return key ? String(h[key]) : ''
}

function isCloudflareBlock(res: Response): boolean {
    if (headerOf(res, 'cf-mitigated').toLowerCase() === 'challenge') return true
    const body = typeof res.data === 'string' ? res.data.slice(0, 12000) : ''
    if ((res.status === 403 || res.status === 503 || res.status === 429) && headerOf(res, 'server').toLowerCase().includes('cloudflare')) {
        return true
    }
    return CF_HTML_RE.test(body)
}

const CF_MESSAGE =
    'CLOUDFLARE BYPASS ERROR:\nO DemonicScans pediu verificação do Cloudflare.\n' +
    'Vá em Configurações → External Sources → MangaDemon, toque no ícone de nuvem, ' +
    'resolva o desafio e feche a janela. Depois tente de novo.'

export class MangaDemon
    implements
        SearchResultsProviding,
        MangaProviding,
        ChapterProviding,
        HomePageSectionsProviding,
        CloudflareBypassRequestProviding
{
    requestManager = App.createRequestManager({
        requestsPerSecond: 3,
        requestTimeout: 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                request.headers = {
                    ...(request.headers ?? {}),
                    referer: `${DOMAIN}/`,
                    'user-agent': await this.requestManager.getDefaultUserAgent(),
                }
                return request
            },
            interceptResponse: async (response: Response): Promise<Response> => response,
        },
    })

    // ---------- Cloudflare ----------

    private bypassRequest(): Request {
        return App.createRequest({
            url: `${DOMAIN}/`,
            method: 'GET',
            headers: { referer: `${DOMAIN}/`, origin: DOMAIN },
        })
    }

    // Nome oficial na 0.8
    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return this.bypassRequest()
    }

    // Nome legado (0.7) que o runtime 0.8.11 também procura — evita o MethodNotImplementedError
    getCloudflareBypassRequest(): Request {
        return this.bypassRequest()
    }

    private async fetch$(url: string, init?: { method?: string; data?: string; headers?: Record<string, string> }): Promise<CheerioAPI> {
        const request = App.createRequest({
            url,
            method: init?.method ?? 'GET',
            data: init?.data,
            headers: init?.headers,
        })
        const response = await this.requestManager.schedule(request, 1)
        if (isCloudflareBlock(response)) throw new Error(CF_MESSAGE)
        if (response.status >= 400) throw new Error(`MangaDemon: HTTP ${response.status} em ${url}`)
        return load(response.data ?? '')
    }

    // ---------- Home ----------

    private sections = [
        { id: 'most_viewed_today', title: 'Most Viewed Today', path: '/index.php', more: false },
        { id: 'latest_translation', title: 'Latest Translation', path: '/translationlist.php', more: true },
        { id: 'latest_updates', title: 'Latest Updates', path: '/lastupdates.php', more: true },
        { id: 'new_titles', title: 'New Titles', path: '/newmangalist.php', more: true },
    ]

    getMangaShareUrl(mangaId: string): string {
        return `${DOMAIN}/manga/${encodeURIComponent(mangaId)}`
    }

    async getHomePageSections(sectionCallback: (section: HomeSection) => void): Promise<void> {
        const promises = this.sections.map(async (s) => {
            const section = App.createHomeSection({
                id: s.id,
                title: s.title,
                containsMoreItems: s.more,
                type: HomeSectionType.singleRowNormal,
            })
            sectionCallback(section)
            const $ = await this.fetch$(`${DOMAIN}${s.path}`)
            section.items = s.id === 'most_viewed_today' ? parseMostViewedToday($) : parseUpdatesList($).items
            sectionCallback(section)
        })
        // Uma seção com erro de Cloudflare propaga o erro (para o app mostrar a mensagem)
        const results = await Promise.allSettled(promises)
        const cf = results.find((r) => r.status === 'rejected' && String((r as PromiseRejectedResult).reason).includes('CLOUDFLARE'))
        if (cf) throw (cf as PromiseRejectedResult).reason
    }

    async getViewMoreItems(homepageSectionId: string, metadata: any): Promise<PagedResults> {
        const s = this.sections.find((x) => x.id === homepageSectionId)
        if (!s || metadata?.done) return App.createPagedResults({ results: [] })
        const page: number = metadata?.page ?? 1
        const $ = await this.fetch$(`${DOMAIN}${s.path}${page > 1 ? `?list=${page}` : ''}`)
        const { items, hasNextPage } = parseUpdatesList($)
        return App.createPagedResults({
            results: items,
            metadata: hasNextPage ? { page: page + 1 } : { done: true },
        })
    }

    // ---------- Manga ----------

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        const $ = await this.fetch$(this.getMangaShareUrl(mangaId))
        return parseMangaDetails($, mangaId)
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const $ = await this.fetch$(this.getMangaShareUrl(mangaId))
        return parseChapters($)
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        const url = chapterId.startsWith('http') ? chapterId : `${DOMAIN}${chapterId.startsWith('/') ? '' : '/'}${chapterId}`
        const $ = await this.fetch$(url)
        const pages = parseChapterPages($)
        if (pages.length === 0) throw new Error('MangaDemon: nenhuma página encontrada neste capítulo.')
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    // ---------- Busca ----------

    async getSearchTags(): Promise<TagSection[]> {
        const $ = await this.fetch$(`${DOMAIN}/advanced.php`)
        return [App.createTagSection({ id: 'genres', label: 'Genres', tags: parseGenres($) })]
    }

    async supportsTagExclusion(): Promise<boolean> {
        return false
    }

    async getSearchResults(query: SearchRequest, metadata: any): Promise<PagedResults> {
        if (metadata?.done) return App.createPagedResults({ results: [] })
        const title = (query.title ?? '').trim()

        if (title) {
            const $ = await this.fetch$(`${DOMAIN}/search.php?manga=${encodeURIComponent(title)}`)
            return App.createPagedResults({ results: parseQuickSearch($), metadata: { done: true } })
        }

        const page: number = metadata?.page ?? 1
        const genres = (query.includedTags ?? []).map((t) => t.id)
        let $: CheerioAPI

        if (genres.length === 0) {
            $ = await this.fetch$(`${DOMAIN}/advanced.php${page > 1 ? `?list=${page}` : ''}`)
        } else if (page === 1) {
            const body = [...genres.map((g) => `genres[]=${encodeURIComponent(g)}`), 'status=all', 'orderby=VIEWS%20DESC', 'submit=Search'].join('&')
            $ = await this.fetch$(`${DOMAIN}/advanced.php`, {
                method: 'POST',
                data: body,
                headers: { 'content-type': 'application/x-www-form-urlencoded' },
            })
        } else {
            const qs = [...genres.map((g) => `genre[]=${encodeURIComponent(g)}`), 'status=all', 'orderby=VIEWS%20DESC', `list=${page}`].join('&')
            $ = await this.fetch$(`${DOMAIN}/advanced.php?${qs}`)
        }

        const { items, hasNextPage } = parseAdvancedSearch($)
        return App.createPagedResults({
            results: items as PartialSourceManga[],
            metadata: hasNextPage ? { page: page + 1 } : { done: true },
        })
    }
}
