const ASCII_ICONS = {
    online: 'ONLINE',
    connecting: 'CONN',
    cooldown: 'WAIT',
    error: 'ERR',
    offline: 'OFFLINE',
    active: '*',
    done: 'DONE',
    mouse: 'MOUSE',
    sortAsc: 'asc',
    sortDesc: 'desc',
    tabs: {
        chat: '',
        quests: '',
        shop: '',
        jobs: '',
        rank: '',
        sync: ''
    }
}

// Monochrome Font Awesome glyphs supported by Nerd Fonts v2 and v3
const NERD_ICONS = {
    online: '\uf111',
    connecting: '\uf110',
    cooldown: '\uf252',
    error: '\uf057',
    offline: '\uf10c',
    active: '\uf005',
    done: '\uf00c',
    mouse: '\uf245',
    sortAsc: '\uf0de',
    sortDesc: '\uf0dd',
    tabs: {
        chat: '\uf0e5',
        quests: '\uf0ae',
        shop: '\uf07a',
        jobs: '\uf0b1',
        rank: '\uf091',
        sync: '\uf021'
    }
}

export function getIcons(nerdEnabled = false) {
    return nerdEnabled ? NERD_ICONS : ASCII_ICONS
}

export function formatTabLabel(idx, label, tabIcon = '') {
    return `[${idx + 1}]${tabIcon ? ` ${tabIcon}` : ''} ${label}`
}
