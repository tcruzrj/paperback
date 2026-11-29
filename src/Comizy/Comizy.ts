/* SPDX-License-Identifier: GPL-3.0-or-later */
import {
    ChapterProviding, CloudflareBypassRequestProviding, ContentRating, HomePageSectionsProviding,
    HomeSection, HomeSectionType, MangaProviding, Request, Response, SearchRequest,
    SearchResultsProviding, SourceInfo, SourceIntents,
} from '@paperback/types'
import { ChapterEntry, chapterPages, chapters, Listing, listing, mangaDetails, mangaFromHtml, pageProps } from './ComizyParser'

const DOMAIN = 'https://comizy.io'
const API = 'https://api.comizy.io'

export const ComizyInfo: SourceInfo = {
    version: '1.0.0', name: 'Comizy', icon: 'icon.png', author: 'Thiago',
    description: 'English manga, manhwa and manhua from Comizy.',
    websiteBaseURL: DOMAIN, contentRating: ContentRating.MATURE, sourceTags: [],
    intents: SourceIntents.MANGA_CHAPTERS | SourceIntents.HOMEPAGE_SECTIONS | SourceIntents.CLOUDFLARE_BYPASS_REQUIRED,
}

export class Comizy implements MangaProviding, ChapterProviding, SearchResultsProviding,
    HomePageSectionsProviding, CloudflareBypassRequestProviding {
    requestManager = App.createRequestManager({
        requestsPerSecond: 3, requestTimeout: 20000,
        interceptor: {
            interceptRequest: async (request: Request): Promise<Request> => {
                request.headers = { ...request.headers, referer: DOMAIN + '/',
                    'user-agent': await this.requestManager.getDefaultUserAgent() }
                return request
            },
            interceptResponse: async (response: Response): Promise<Response> => response,
        },
    })

    getCloudflareBypassRequest() {
        return App.createRequest({ url: DOMAIN, method: 'GET', headers: { referer: DOMAIN + '/' } })
    }

    async getCloudflareBypassRequestAsync() {
        return App.createRequest({ url: DOMAIN, method: 'GET', headers: {
            referer: DOMAIN + '/', 'user-agent': await this.requestManager.getDefaultUserAgent(),
        } })
    }

    private async fetch(url: string): Promise<string> {
        const response = await this.requestManager.schedule(App.createRequest({ url, method: 'GET' }), 1)
        const body = response.data ?? ''
        const headers = Object.entries(response.headers ?? {}).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()])
        const blocked = headers.some(([k, v]) => (k === 'cf-mitigated' && v === 'challenge') ||
            (k === 'server' && v.includes('cloudflare') && [403, 429, 503].includes(response.status)))
        if (blocked || /cf-browser-verification|cf_chl_opt|<title>Just a moment|Attention Required!\s*\|\s*Cloudflare/i.test(body.slice(0, 16000))) {
            throw new Error('CLOUDFLARE BYPASS ERROR: Open the cloud icon for Comizy in External Sources, complete verification and retry.')
        }
        if (response.status >= 400) throw new Error('Comizy: HTTP ' + response.status + ' for ' + url)
        return body
    }

    getMangaShareUrl(mangaId: string) {
        return DOMAIN + '/' + encodeURIComponent(mangaId)
    }

    async getMangaDetails(mangaId: string) {
        return mangaDetails(mangaFromHtml(await this.fetch(this.getMangaShareUrl(mangaId))))
    }

    async getChapters(mangaId: string) {
        const manga = mangaFromHtml(await this.fetch(this.getMangaShareUrl(mangaId)))
        const url = API + '/titles/' + encodeURIComponent(manga.id) + '/chapters'
        const body = await this.fetch(manga.cv ? url + '?cv=' + encodeURIComponent(manga.cv) : url)
        const data: { chapters: ChapterEntry[] } = JSON.parse(body).data
        return chapters(data.chapters)
    }

    async getChapterDetails(mangaId: string, chapterId: string) {
        const html = await this.fetch(this.getMangaShareUrl(mangaId) + '/' + encodeURIComponent(chapterId))
        return App.createChapterDetails({ id: chapterId, mangaId, pages: chapterPages(html) })
    }

    async getSearchResults(query: SearchRequest, metadata?: { page?: number; cursor?: string }) {
        const page = metadata?.page ?? 1
        const types = (query.includedTags ?? []).map(tag => tag.id).join(',')
        const title = (query.title ?? '').trim()
        if (!title && !types) return this.getViewMoreItems('latest', metadata)
        const url = API + '/titles/search?page=' + page + '&limit=24' +
            (metadata?.cursor ? '&cursor=' + encodeURIComponent(metadata.cursor) : '') +
            (title ? '&q=' + encodeURIComponent(title) : '') +
            (types ? '&type=' + encodeURIComponent(types) : '')
        return listing(JSON.parse(await this.fetch(url)).data, page, true)
    }

    async supportsTagExclusion() { return false }

    async getSearchTags() {
        return [App.createTagSection({ id: 'type', label: 'Type', tags: ['Manga', 'Manhwa', 'Manhua'].map(label =>
            App.createTag({ id: label.toLowerCase(), label })) })]
    }

    async getViewMoreItems(sectionId: string, metadata?: { page?: number }) {
        if (sectionId !== 'latest') return App.createPagedResults({ results: [] })
        const page = metadata?.page ?? 1
        return listing(pageProps<Listing>(await this.fetch(DOMAIN + '/latest?page=' + page)), page)
    }

    async getHomePageSections(callback: (section: HomeSection) => void) {
        const section = App.createHomeSection({ id: 'latest', title: 'Latest Updates',
            type: HomeSectionType.singleRowNormal, containsMoreItems: true })
        section.items = (await this.getViewMoreItems('latest')).results
        callback(section)
    }
}
