import { percent } from './format'

/**
 * Cost factors of routing/profiles/ride.brf: 1 is neutral, 5 makes such a way count five times its length.
 * Above about 10 a waypoint in a forest makes BRouter search a huge area for nearly the same route.
 */
export type Costs = Partial<
    Record<
        | 'unpaved'
        | 'paved'
        | 'cobble'
        | 'slow'
        | 'residential'
        | 'primary'
        | 'secondary'
        | 'tertiary'
        | 'nocycleway'
        | 'noroute'
        | 'climb'
        | 'flat'
        | 'traffic',
        number
    >
>

/** What kind of ride the user wants. Each type shapes the routing, the ranking of suggestions and the time estimate. */
export interface RideType {
    id: string
    name: string
    hint: string
    /** hero sky colour, light and dark */
    sky: [string, string]
    costs: Costs
    /** share of FTP held uphill, used by the riding-time model */
    effort: number
    /** rolling resistance coefficient */
    crr: number
    /** search form defaults, distances in km */
    length: { min: number; max: number; step: number; initial: number }
    /** lower is a better match, about 0..1 per term */
    mismatch: (m: RouteFacts) => number
}

/** Shares are 0..1 of the route distance. */
export interface RouteFacts {
    paved: number
    unpaved: number
    network: number
    busy: number
    climbPerKm: number
    turnsPerKm: number
    /** primary to tertiary roads; missing in older tours, like cycleway */
    main?: number
    cycleway?: number
}

export const AVOID_CLIMBS: Costs = { climb: 4 }
export const AVOID_FLAT: Costs = { climb: 0, flat: 2 }

export type WaysId = 'any' | 'quiet' | 'side' | 'bike' | 'bikeonly'

/**
 * Which ways the user prefers to ride on, independent of the ride type.
 * All options apply finite BRouter cost multipliers (soft preferences), never hard exclusions:
 * hard exclusions break routing whenever a start, target, or gap has no matching way.
 */
export interface Ways {
    id: WaysId
    name: string
    /** False because routing uses finite penalties rather than strict exclusions. */
    strict: false
    /** Shown in the planner to clarify that deviations are possible. */
    hint?: string
    costs: Costs
    /** added to the ranking of suggestions, lower is better */
    mismatch: (m: RouteFacts) => number
}

export interface WaysDeviation {
    /** Share (0..1) of the route outside the preferred way class. */
    share: number
    kind: 'cycleway' | 'main'
    /** User-facing German description of the fallback. */
    message: string
}

export const WAYS: Ways[] = [
    { id: 'any', name: 'Alle Straßen und Wege', strict: false, costs: {}, mismatch: () => 0 },
    {
        id: 'quiet',
        name: 'Viel befahrene Straßen meiden',
        strict: false,
        costs: { primary: 10, secondary: 5, traffic: 6 },
        mismatch: m => m.busy * 4,
    },
    {
        id: 'side',
        name: 'Nebenstraßen bevorzugt',
        strict: false,
        hint: 'Präferenz, keine Sperre: Wenn ein Ziel nur über größere Straßen erreichbar ist, weicht die Route dorthin aus.',
        costs: { primary: 20, secondary: 20, tertiary: 20 },
        mismatch: m => (m.main ?? 0) * 8,
    },
    {
        id: 'bike',
        name: 'So viel Radweg wie möglich',
        strict: false,
        costs: { nocycleway: 7, primary: 2.5, secondary: 2.5, tertiary: 2.5 },
        mismatch: m => (1 - (m.cycleway ?? 0)) * 3,
    },
    {
        id: 'bikeonly',
        name: 'Möglichst nur Radweg',
        strict: false,
        hint: 'Präferenz, keine Sperre: Lücken im Radwegnetz werden möglichst über Nebenstraßen überbrückt.',
        // forbidding everything else finds no route at all: hardly any start lies on a cycleway
        costs: { nocycleway: 15, primary: 3, secondary: 3, tertiary: 3 },
        mismatch: m => (1 - (m.cycleway ?? 0)) * 8,
    },
]

export const waysOf = (id: WaysId | undefined): Ways => WAYS.find(w => w.id === id) ?? WAYS[0]

/** Formats a positive deviation share without rounding tiny values down to "0 %". */
export const formatDeviationShare = (share: number): string => (share > 0 && share < 0.005 ? '< 1 %' : percent(share))

/** Reports when a routed track leaves the preferred way class for `side` or `bikeonly`. */
export function waysDeviation(ways: WaysId | undefined, facts: RouteFacts | null | undefined): WaysDeviation | null {
    if (!facts) return null
    if (ways === 'bikeonly' && facts.cycleway !== undefined && facts.cycleway < 1) {
        const share = 1 - facts.cycleway
        const shareText = formatDeviationShare(share)
        return {
            share,
            kind: 'cycleway',
            message: `Diese Route führt zu ${shareText} über andere Wege (Präferenz, keine harte Sperre).`,
        }
    }
    if (ways === 'side' && facts.main !== undefined && facts.main > 0) {
        const shareText = formatDeviationShare(facts.main)
        return {
            share: facts.main,
            kind: 'main',
            message: `Diese Route enthält ${shareText} größere Straßen (Präferenz, keine harte Sperre).`,
        }
    }
    return null
}

const TOUR_LENGTH = { min: 10, max: 150, step: 5, initial: 50 }

export const RIDE_TYPES: RideType[] = [
    {
        id: 'tour',
        name: 'Tour',
        hint: 'Ausgewogen, für alles dazwischen',
        sky: ['#7cc6cf', '#2c7482'],
        costs: {},
        effort: 0.65,
        crr: 0.006,
        length: TOUR_LENGTH,
        mismatch: m => m.busy,
    },
    {
        id: 'schnell',
        name: 'Schnell',
        hint: 'Glatter Asphalt, wenig Abzweigungen',
        sky: ['#ff7a59', '#a8432f'],
        costs: { unpaved: 6, cobble: 3, slow: 2.5 },
        effort: 0.75,
        crr: 0.005,
        length: { ...TOUR_LENGTH, initial: 60 },
        mismatch: m => m.unpaved * 2 + m.turnsPerKm / 5 + m.climbPerKm / 60,
    },
    {
        id: 'huegelig',
        name: 'Hügelig',
        hint: 'So viele Höhenmeter wie möglich',
        sky: ['#b9a7ea', '#62509c'],
        costs: { unpaved: 5, ...AVOID_FLAT },
        effort: 0.75,
        crr: 0.005,
        length: TOUR_LENGTH,
        mismatch: m => Math.max(0, 1 - m.climbPerKm / 40) + m.unpaved,
    },
    {
        id: 'gravel',
        name: 'Gravel',
        hint: 'Schotter und Forststraßen, kein Trail',
        sky: ['#ffb443', '#8c6820'],
        costs: { paved: 5, primary: 2.5, secondary: 2.5 },
        effort: 0.7,
        crr: 0.009,
        length: TOUR_LENGTH,
        mismatch: m => 1 - m.unpaved + m.busy,
    },
    {
        id: 'crit',
        name: 'Kriterium',
        hint: 'Kurze, flache Runde zum Wiederholen',
        sky: ['#f4d35e', '#7d6e27'],
        costs: { unpaved: 10, cobble: 10, primary: 3, secondary: 3, ...AVOID_CLIMBS },
        effort: 0.95,
        crr: 0.004,
        length: { min: 1, max: 10, step: 0.5, initial: 3 },
        mismatch: m => m.unpaved * 3 + m.busy + m.climbPerKm / 15,
    },
    {
        id: 'tt',
        name: 'Zeitfahren',
        hint: 'Flach, gerade, möglichst ungestört',
        sky: ['#a9c4e6', '#446896'],
        costs: { unpaved: 10, slow: 5, residential: 2, ...AVOID_CLIMBS },
        effort: 0.95,
        crr: 0.004,
        length: { min: 5, max: 60, step: 1, initial: 20 },
        mismatch: m => m.unpaved * 3 + m.climbPerKm / 12 + m.turnsPerKm / 2,
    },
    {
        id: 'genuss',
        name: 'Genuss',
        hint: 'Radwege und ruhige Straßen',
        sky: ['#9ad0a0', '#3a734c'],
        costs: { noroute: 2.5, primary: 5, secondary: 5, climb: 2 },
        effort: 0.55,
        crr: 0.006,
        length: { ...TOUR_LENGTH, max: 100, initial: 35 },
        mismatch: m => 1 - m.network + m.busy * 2 + m.climbPerKm / 30,
    },
]

export const rideType = (id: string): RideType => RIDE_TYPES.find(t => t.id === id) ?? RIDE_TYPES[0]
