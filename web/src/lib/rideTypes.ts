/** What kind of ride the user wants. Each type shapes the routing, the ranking of suggestions and the time estimate. */
export interface Rule {
    if: string
    multiply_by: string
}

export interface RideType {
    id: string
    name: string
    hint: string
    /** hero sky colour, light and dark */
    sky: [string, string]
    /** GraphHopper priority rules. Factors must stay <= 1: Landmarks routing rejects anything that makes edges cheaper. */
    rules: Rule[]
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

const UNPAVED =
    'surface == GRAVEL || surface == FINE_GRAVEL || surface == COMPACTED || surface == UNPAVED || surface == GROUND || surface == DIRT || surface == GRASS || surface == SAND || (surface == MISSING && (road_class == TRACK || road_class == PATH))'
const PAVED =
    'surface == ASPHALT || surface == PAVED || surface == CONCRETE || surface == PAVING_STONES || (surface == MISSING && road_class != TRACK && road_class != PATH)'
const BUSY = 'road_class == PRIMARY || road_class == SECONDARY'
const SLOW = 'road_class == PEDESTRIAN || road_class == FOOTWAY || road_class == LIVING_STREET || road_class == SERVICE'

const rule = (condition: string, factor: number): Rule => ({ if: condition, multiply_by: String(factor) })
const steeperThan = (percent: number) => `average_slope > ${percent} || average_slope < -${percent}`
export const AVOID_CLIMBS = rule(steeperThan(3), 0.3)
export const AVOID_FLAT = rule('average_slope < 2 && average_slope > -2', 0.5)

const MAIN = 'road_class == PRIMARY || road_class == SECONDARY || road_class == TERTIARY'
const NO_CYCLEWAY = `road_class != CYCLEWAY && (bike_road_access != DESIGNATED || ${MAIN})`

export type WaysId = 'any' | 'quiet' | 'side' | 'bike' | 'bikeonly'

/** Which ways the user wants to ride on, independent of the ride type. */
export interface Ways {
    id: WaysId
    name: string
    rules: Rule[]
    /** added to the ranking of suggestions, lower is better */
    mismatch: (m: RouteFacts) => number
}

export const WAYS: Ways[] = [
    { id: 'any', name: 'Alle Straßen und Wege', rules: [], mismatch: () => 0 },
    {
        id: 'quiet',
        name: 'Viel befahrene Straßen meiden',
        // OSM has no traffic counts: road class and speed limit stand in. A missing limit counts as fast, as on most rural roads.
        rules: [
            rule('road_class == PRIMARY', 0.1),
            rule('road_class == SECONDARY', 0.2),
            rule('road_class == TERTIARY && max_speed > 60', 0.6),
        ],
        mismatch: m => m.busy * 4,
    },
    { id: 'side', name: 'Nur Nebenstraßen', rules: [rule(MAIN, 0.01)], mismatch: m => (m.main ?? 0) * 8 },
    {
        id: 'bike',
        name: 'So viel Radweg wie möglich',
        rules: [rule(NO_CYCLEWAY, 0.15), rule(MAIN, 0.4)],
        mismatch: m => (1 - (m.cycleway ?? 0)) * 3,
    },
    {
        id: 'bikeonly',
        name: 'Nur Radweg',
        // forbidding everything else finds no route at all: hardly any start lies on a cycleway
        rules: [rule(NO_CYCLEWAY, 0.02), rule(MAIN, 0.3)],
        mismatch: m => (1 - (m.cycleway ?? 0)) * 8,
    },
]

export const waysOf = (id: WaysId | undefined): Ways => WAYS.find(w => w.id === id) ?? WAYS[0]

const TOUR_LENGTH = { min: 10, max: 150, step: 5, initial: 50 }

export const RIDE_TYPES: RideType[] = [
    {
        id: 'tour',
        name: 'Tour',
        hint: 'Ausgewogen, für alles dazwischen',
        sky: ['#7cc6cf', '#2c7482'],
        rules: [],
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
        rules: [rule(UNPAVED, 0.05), rule('surface == COBBLESTONE', 0.3), rule(SLOW, 0.4)],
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
        rules: [rule(UNPAVED, 0.15), AVOID_FLAT],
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
        rules: [rule(PAVED, 0.2), rule(BUSY, 0.4), rule('mtb_rating > 2', 0.2)],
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
        rules: [rule(UNPAVED, 0.02), rule('surface == COBBLESTONE', 0.1), rule(BUSY, 0.3), AVOID_CLIMBS],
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
        rules: [rule(UNPAVED, 0.02), rule(SLOW, 0.2), rule('road_class == RESIDENTIAL', 0.5), AVOID_CLIMBS],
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
        rules: [rule('bike_network == MISSING', 0.4), rule(BUSY, 0.2), rule(steeperThan(5), 0.4)],
        effort: 0.55,
        crr: 0.006,
        length: { ...TOUR_LENGTH, max: 100, initial: 35 },
        mismatch: m => 1 - m.network + m.busy * 2 + m.climbPerKm / 30,
    },
]

export const rideType = (id: string): RideType => RIDE_TYPES.find(t => t.id === id) ?? RIDE_TYPES[0]
