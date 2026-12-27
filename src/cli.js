import { createElement as h } from 'react'
import { render } from 'ink'
import { loadConfig } from './config.js'
import { loadLocalDatasets } from './storage.js'
import { DISABLE_SGR_MOUSE } from './ui/mouse.js'
import { App } from './ui/App.js'

const HELP_TEXT = `mc-esgui TUI - Modular Minecraft economy & server terminal UI

Usage:
  node src/cli.js [options]

Options:
  --offline     Start in offline mode (browse local data/ without connecting)
  --online      Start and attempt connecting to MC_HOST:MC_PORT from .env (default)
  --mouse       Enable optional SGR mouse support on start (toggle with [m])
  --nerd-icons  Enable monochrome Nerd Font icons (or set MC_NERD_ICONS=true)
  --help, -h    Show this help message
`

function main() {
    const args = process.argv.slice(2)
    if (args.includes('--help') || args.includes('-h')) {
        process.stdout.write(HELP_TEXT)
        return
    }

    const offlineOnly = args.includes('--offline')
    const initialMouse = args.includes('--mouse')
    const config = loadConfig()
    const nerdIcons = args.includes('--nerd-icons') || Boolean(config.nerdIcons)
    const initialData = loadLocalDatasets()

    let mcClient = null
    let mouseActive = false
    const app = render(
        h(App, {
            config,
            offlineOnly,
            initialData,
            initialMouse,
            nerdIcons,
            onClientReady: (client) => {
                mcClient = client
            },
            onMouseChange: (active) => {
                mouseActive = active
            }
        }),
        { exitOnCtrlC: false }
    )

    const cleanup = () => {
        if (mouseActive) {
            try { process.stdout.write(DISABLE_SGR_MOUSE) } catch (_) {}
            mouseActive = false
        }
        try { mcClient?.disconnect() } catch (_) {}
    }

    process.once('SIGINT', () => {
        cleanup()
        app.unmount()
        process.exit(0)
    })
    process.once('SIGTERM', () => {
        cleanup()
        app.unmount()
        process.exit(0)
    })
}

main()
