import crypto from 'node:crypto'
import readline from 'node:readline/promises'
import { stdin as input, stdout as output } from 'node:process'
import { pathToFileURL } from 'node:url'
import { loadConfig } from '../config.js'
import { DATA_DIR } from '../storage.js'
import { createAuthStore } from './store.js'

const GENERATED_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789!@#$%&*_-'

export function generateAdminPassword(length = 20) {
    const chars = []
    for (let i = 0; i < length; i++) {
        chars.push(GENERATED_ALPHABET[crypto.randomInt(0, GENERATED_ALPHABET.length)])
    }
    return chars.join('')
}

function parseArgs(argv = []) {
    const out = {
        username: '',
        password: '',
        mcUsername: '',
        list: false,
        generate: false,
        fromEnv: false,
        help: false
    }
    for (let i = 0; i < argv.length; i++) {
        const arg = String(argv[i])
        if (arg === '--username' && i + 1 < argv.length) out.username = String(argv[++i])
        else if (arg === '--password' && i + 1 < argv.length) out.password = String(argv[++i])
        else if (arg === '--mc-username' && i + 1 < argv.length) out.mcUsername = String(argv[++i])
        else if (arg === '--list') out.list = true
        else if (arg === '--generate' || arg === '-g') out.generate = true
        else if (arg === '--from-env') out.fromEnv = true
        else if (arg === '--help' || arg === '-h') out.help = true
    }
    return out
}

function printHelp(stdout) {
    stdout('Usage: npm run admin:reset -- [options]')
    stdout('')
    stdout('Options:')
    stdout('  --list                 Show existing admin accounts')
    stdout('  --generate, -g         Reset admin with a random password (printed once)')
    stdout('  --from-env             Reset admin using MC_ADMIN_PASSWORD from .env')
    stdout('  --username <name>      Target admin web username')
    stdout('  --password <pass>      Set a specific password (min 8 chars)')
    stdout('  --mc-username <name>   Minecraft username when creating a new admin')
    stdout('  --help, -h             Show this help')
}

export async function runAdminCli({
    argv = process.argv.slice(2),
    env = process.env,
    dataDir = DATA_DIR,
    askFn = null,
    stdout = (line) => console.log(line),
    stderr = (line) => console.error(line)
} = {}) {
    const args = parseArgs(argv)
    if (args.help) {
        printHelp(stdout)
        return 0
    }

    const cfg = loadConfig(env, { loadEnv: env === process.env })
    const store = createAuthStore({
        dataDir,
        guestUsername: cfg.guest.username,
        sessionTtlHours: cfg.authConfig.sessionTtlHours
    })

    const users = store.listUsers()
    const admins = users.filter((u) => u.role === 'admin')

    if (args.list) {
        if (admins.length === 0) {
            stdout('No admin accounts found.')
            return 0
        }
        stdout('Admin accounts:')
        for (const a of admins) {
            stdout(`  - ${a.webUsername} (status: ${a.status}, mc: ${a.mcUsername || '-'})`)
        }
        return 0
    }

    const defaultUsername = args.username
        || admins[0]?.webUsername
        || cfg.authConfig.adminUsername
        || 'admin'
    let webUsername = defaultUsername
    let mcUsername = args.mcUsername || cfg.authConfig.adminMcUsername || ''
    let password = args.password || ''
    let generated = false

    if (args.fromEnv) {
        const envPass = String(cfg.authConfig.adminPassword || env.MC_ADMIN_PASSWORD || '')
        if (!envPass) {
            stderr('MC_ADMIN_PASSWORD is not set in environment or .env.')
            return 1
        }
        password = envPass
    } else if (args.generate) {
        password = generateAdminPassword(20)
        generated = true
    } else if (!password) {
        let rl = null
        const ask = askFn || (async (promptText) => {
            if (!rl) rl = readline.createInterface({ input, output })
            return rl.question(promptText)
        })
        try {
            if (admins.length > 0 && !args.username) {
                stdout(`Existing admin(s): ${admins.map((a) => a.webUsername).join(', ')}`)
            }
            if (!args.username) {
                const ansUser = String(await ask(`Admin web username [${webUsername}]: `)).trim()
                if (ansUser) webUsername = ansUser
            }
            const targetExists = users.some((u) => u.webUsername.toLowerCase() === webUsername.toLowerCase())
            if (!targetExists && !args.mcUsername) {
                const ansMc = String(await ask(`Admin MC username [${mcUsername || 'optional'}]: `)).trim()
                if (ansMc) mcUsername = ansMc
            }
            const ansPw = String(await ask('New admin password (min 8 chars, blank = auto-generate): ')).trim()
            if (ansPw) {
                password = ansPw
            } else {
                password = generateAdminPassword(20)
                generated = true
            }
        } finally {
            rl?.close?.()
        }
    }

    const existing = users.find((u) => u.webUsername.toLowerCase() === webUsername.toLowerCase())
    if (existing) {
        if (existing.role !== 'admin') {
            stderr(`User "${existing.webUsername}" exists and is not an admin.`)
            return 1
        }
        const res = store.resetUserPassword(existing.id, password)
        if (!res.ok) {
            stderr(res.message || res.reason)
            return 1
        }
        if (existing.status !== 'active') {
            store.setUserStatus(existing.id, 'active')
        }
        stdout(`Admin password reset for "${existing.webUsername}". Existing sessions revoked.`)
        if (generated) {
            stdout(`New password: ${password}`)
            stdout('Save this password now; it will not be shown again.')
        }
        return 0
    }

    const boot = store.bootstrapAdmin({ webUsername, password, mcUsername })
    if (!boot.created) {
        stderr(boot.message || boot.reason || 'Could not create admin.')
        return 1
    }
    stdout(`Admin account created for "${boot.user.webUsername}".`)
    if (generated) {
        stdout(`New password: ${password}`)
        stdout('Save this password now; it will not be shown again.')
    }
    return 0
}

const isMain = process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url
if (isMain) {
    runAdminCli().then((code) => {
        if (code) process.exit(code)
    }).catch((err) => {
        console.error(err?.message || err)
        process.exit(1)
    })
}
