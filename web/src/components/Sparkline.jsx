import { fmtMoney } from '../format.js'

const VIEW_W = 240
const VIEW_H = 48
const PAD_X = 6
const PAD_Y = 6

export function Sparkline({ points = [], valueKey = 'sell_unit', color = 'var(--ui-green)', label = 'Sell/u' }) {
    const valid = (Array.isArray(points) ? points : [])
        .map((p) => ({ at: p?.captured_at || '', val: p?.[valueKey] }))
        .filter((p) => typeof p.val === 'number' && Number.isFinite(p.val))

    if (valid.length < 2) {
        return (
            <div className="p-2 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)]">
                <div className="flex items-center justify-between text-[11px] text-[var(--ui-muted)] mb-1">
                    <span>{label}</span>
                    <span className="num">{valid.length === 1 ? fmtMoney(valid[0].val) : '-'}</span>
                </div>
                <div className="h-9 flex items-center justify-center text-[11px] text-[var(--ui-muted)]">
                    Butuh &ge; 2 sinkron /shop untuk tren
                </div>
            </div>
        )
    }

    const vals = valid.map((p) => p.val)
    const minVal = Math.min(...vals)
    const maxVal = Math.max(...vals)
    const lastVal = vals[vals.length - 1]
    const span = maxVal - minVal
    const innerW = VIEW_W - PAD_X * 2
    const innerH = VIEW_H - PAD_Y * 2

    const coords = valid.map((p, idx) => {
        const x = PAD_X + (idx / (valid.length - 1)) * innerW
        const y = span === 0
            ? PAD_Y + innerH / 2
            : PAD_Y + (1 - (p.val - minVal) / span) * innerH
        return { x: Number(x.toFixed(2)), y: Number(y.toFixed(2)) }
    })

    const polyline = coords.map((c) => `${c.x},${c.y}`).join(' ')
    const end = coords[coords.length - 1]

    return (
        <div className="p-2 rounded border border-[var(--ui-border)] bg-[var(--ui-bg)]">
            <div className="flex items-center justify-between text-[11px] mb-1">
                <span className="text-[var(--ui-muted)]">{label}</span>
                <span className="num text-[var(--ui-text)]">{fmtMoney(lastVal)}</span>
            </div>
            <svg
                viewBox={`0 0 ${VIEW_W} ${VIEW_H}`}
                className="w-full h-11 block"
                role="img"
                aria-label={`${label} price trend`}
            >
                <line
                    x1={PAD_X}
                    y1={VIEW_H - PAD_Y}
                    x2={VIEW_W - PAD_X}
                    y2={VIEW_H - PAD_Y}
                    stroke="var(--ui-border)"
                    strokeWidth="1"
                />
                <polyline
                    points={polyline}
                    fill="none"
                    stroke={color}
                    strokeWidth="1.5"
                    strokeLinejoin="round"
                    strokeLinecap="round"
                />
                <circle cx={end.x} cy={end.y} r="2.5" fill={color} />
            </svg>
            <div className="flex items-center justify-between text-[11px] num text-[var(--ui-muted)] mt-0.5">
                <span>min {fmtMoney(minVal)}</span>
                <span>{valid.length} titik</span>
                <span>max {fmtMoney(maxVal)}</span>
            </div>
        </div>
    )
}
