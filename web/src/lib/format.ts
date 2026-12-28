const number = (digits: number) =>
    new Intl.NumberFormat('de-AT', { minimumFractionDigits: digits, maximumFractionDigits: digits })
const whole = number(0)
const tenth = number(1)

// de-AT groups with a narrow no-break space, which reads well in tables and headlines alike
export const int = (v: number) => whole.format(v)
export const dec = (v: number) => tenth.format(v)
export const km = (metres: number) => (metres >= 99_950 ? int(metres / 1000) : dec(metres / 1000)) + ' km'
export const hm = (metres: number) => int(metres) + ' Hm'
export const percent = (share: number) => int(share * 100) + ' %'

export function duration(seconds: number): string {
    const minutes = Math.round(seconds / 60)
    return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')} h`
}

export function date(iso: string): string {
    const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
    return `${d}.${m}.${y}`
}

const COMPASS = ['Norden', 'Nordosten', 'Osten', 'Südosten', 'Süden', 'Südwesten', 'Westen', 'Nordwesten']
export const compass = (heading: number) => COMPASS[Math.round(heading / 45) % 8]

export const walkingLabel = (walking: readonly { from: number; to: number }[]) =>
    `${int(Math.ceil(walking.reduce((m, w) => m + w.to - w.from, 0)))} m schieben`
