/* SPDX-License-Identifier: GPL-3.0-or-later */
import {
    Chapter, ChapterDetails, ChapterProviding, CloudflareBypassRequestProviding, ContentRating,
    HomePageSectionsProviding, HomeSection, HomeSectionType, MangaProviding, PagedResults, Request,
    Response, SearchRequest, SearchResultsProviding, SourceInfo, SourceIntents, SourceManga,
} from '@paperback/types'
import { ChapterEntry, cleanSlug, DOMAIN, parseChapters, parseDetails, parseList, parsePages, Series } from './AsuraScansParser'

const API = 'https://api.asurascans.com/api'
const LIMIT = 20

export const AsuraScansInfo: SourceInfo = {
    version: '5.0.0', name: 'AsuraScans', icon: 'icon.png', author: 'Thiago',
    description: 'Extension that pulls manga from asurascans.com',
    websiteBaseURL: DOMAIN, contentRating: ContentRating.MATURE, sourceTags: [],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS | SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
}

export class AsuraScans implements MangaProviding, ChapterProviding, SearchResultsProviding,
    HomePageSectionsProviding, CloudflareBypassRequestProviding {
    requestManager = App.createRequestManager({
        requestsPerSecond: 3, requestTimeout: 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                request.headers = { ...request.headers, referer: `${DOMAIN}/`,
                    'user-agent': await this.requestManager.getDefaultUserAgent() }
                return request
            },
            interceptResponse: async (response: Response): Promise<Response> => response,
        },
    })

    getCloudflareBypassRequest() {
        return App.createRequest({ url: DOMAIN, method: 'GET', headers: { referer: `${DOMAIN}/` } })
    }

    async getCloudflareBypassRequestAsync(): Promise<Request> {
        return App.createRequest({ url: DOMAIN, method: 'GET', headers: {
            referer: `${DOMAIN}/`, 'user-agent': await this.requestManager.getDefaultUserAgent(),
        } })
    }

    private async fetch(url: string): Promise<string> {
        const response = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
        const body = response.data ?? ''
        if ([403, 429, 503].includes(response.status) || /<title>Just a moment|cf_chl_opt/i.test(body.slice(0, 16000))) {
            throw new Error('CLOUDFLARE BYPASS ERROR: abra a AsuraScans em External Sources, toque no ícone de nuvem, resolva a verificação e tente de novo.')
        }
        if (response.status === 404) throw new Error('AsuraScans: obra ou capítulo não encontrado no site.')
        if (response.status >= 400) throw new Error(`AsuraScans: HTTP ${response.status}`)
        return body
    }

    private async series(mangaId: string): Promise<Series> {
        return JSON.parse(await this.fetch(`${API}/series/${encodeURIComponent(cleanSlug(mangaId))}`)).series
    }

    private async list(params: string, page: number): Promise<PagedResults> {
        const json = JSON.parse(await this.fetch(`${API}/series?offset=${(page - 1) * LIMIT}&limit=${LIMIT}${params}`))
        return App.createPagedResults({
            results: parseList(json.data ?? []),
            metadata: json.meta?.has_more ? { page: page + 1 } : undefined,
        })
    }

    getMangaShareUrl(mangaId: string): string {
        return `${DOMAIN}/comics/${mangaId}`
    }

    async getMangaDetails(mangaId: string): Promise<SourceManga> {
        return parseDetails(mangaId, await this.series(mangaId))
    }

    async getChapters(mangaId: string): Promise<Chapter[]> {
        const body = await this.fetch(`${API}/series/${encodeURIComponent(cleanSlug(mangaId))}/chapters`)
        return parseChapters((JSON.parse(body).data ?? []) as ChapterEntry[])
    }

    async getChapterDetails(mangaId: string, chapterId: string): Promise<ChapterDetails> {
        // O final do endereço muda de tempos em tempos, então vem sempre da API
        const path = (await this.series(mangaId)).public_url ?? `/comics/${cleanSlug(mangaId)}`
        const pages = parsePages(await this.fetch(`${DOMAIN}${path}/chapter/${chapterId}`))
        return App.createChapterDetails({ id: chapterId, mangaId, pages })
    }

    async getSearchResults(query: SearchRequest, metadata: any): Promise<PagedResults> {
        const title = (query.title ?? '').trim()
        return this.list(title ? `&search=${encodeURIComponent(title)}` : '&sort=popular&order=desc', metadata?.page ?? 1)
    }

    async getViewMoreItems(sectionId: string, metadata: any): Promise<PagedResults> {
        return this.list(`&sort=${sectionId}&order=desc`, metadata?.page ?? 1)
    }

    async getHomePageSections(callback: (section: HomeSection) => void): Promise<void> {
        await Promise.all([['latest', 'Latest Updates'], ['popular', 'Popular']].map(async ([id, title]) => {
            const section = App.createHomeSection({ id: id!, title: title!, type: HomeSectionType.singleRowNormal, containsMoreItems: true })
            callback(section)
            section.items = (await this.getViewMoreItems(id!, undefined)).results
            callback(section)
        }))
    }
}
