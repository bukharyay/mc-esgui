import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { readJsonSafe, writeTextAtomic, writeJsonAtomic } from './fsUtil.js'
import { loadPreviousShopSnapshot } from './services/history.js'

export { readJsonSafe, writeTextAtomic, writeJsonAtomic }

const __dirname = path.dirname(fileURLToPath(import.meta.url))
export const DATA_DIR = path.resolve(__dirname, '..', 'data')
export const HISTORY_DIR = path.join(DATA_DIR, 'history')

export function dataPath(filename) {
    return path.join(DATA_DIR, filename)
}

export const PLAYER_STATE_PATH = dataPath('player_state.json')

export function loadPlayerState(filePath = PLAYER_STATE_PATH) {
    const raw = readJsonSafe(filePath, { balance: null, updated_at: null })
    const balance = typeof raw.balance === 'number' && Number.isFinite(raw.balance) ? raw.balance : null
    const updated_at = typeof raw.updated_at === 'string' ? raw.updated_at : null
    return { balance, updated_at }
}

export function savePlayerState(balance, filePath = PLAYER_STATE_PATH, now = new Date()) {
    const safeBal = typeof balance === 'number' && Number.isFinite(balance) ? balance : null
    writeJsonAtomic(filePath, {
        balance: safeBal,
        updated_at: now.toISOString()
    })
}

export function loadLocalDatasets() {
    const shopNormalized = readJsonSafe(dataPath('shop_normalized.json'), [])
    return {
        shopCatalog: readJsonSafe(dataPath('shop_catalog_clean.json'), []),
        shopNormalized,
        shopHistoryPrev: loadPreviousShopSnapshot(HISTORY_DIR, shopNormalized),
        playerState: loadPlayerState(),
        jobsCatalog: readJsonSafe(dataPath('jobs_catalog.json'), { jobs_list: [], job_details: [], chat_logs: [] }),
        jobsInfo: readJsonSafe(dataPath('jobs_info_logs.json'), { collected_at: null, jobs: {} }),
        jobsStats: readJsonSafe(dataPath('jobs_stats_dump.json'), { captured_at: null, stats: {}, limit: null }),
        jobsQuests: readJsonSafe(dataPath('jobs_quests_dump.json'), { chat: [], windows: [] }),
        ranking: readJsonSafe(dataPath('activity_ranking.json'), []),
        recipes: readJsonSafe(dataPath('recipes.json'), []),
        riwayat: readJsonSafe(dataPath('riwayat_dump.json'), {
            captured_at: null,
            items: [],
            summary: { totalBuy: 0, totalSell: 0, netCashflow: 0, countBuy: 0, countSell: 0, byDay: [], topExpenses: [], topIncome: [] },
            unparsedCount: 0
        }),
        serverQuests: readJsonSafe(dataPath('server_quests_dump.json'), {
            captured_at: null,
            categories: [],
            quests: [],
            unparsedCount: 0
        }),
        baltop: readJsonSafe(dataPath('baltop_dump.json'), {
            captured_at: null,
            serverTotal: null,
            entries: []
        }),
        jobsToplist: readJsonSafe(dataPath('jobs_toplist_dump.json'), {
            captured_at: null,
            job: 'global',
            title: '',
            entries: []
        }),
        driftState: readJsonSafe(dataPath('drift_state.json'), {})
    }
}
