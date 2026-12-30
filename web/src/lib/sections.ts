export type Road = 'main' | 'regional' | 'local' | 'cycle' | 'track' | 'path' | 'unknown'
export type Ground = 'paved' | 'blocks' | 'gravel' | 'natural' | 'unknown'
/** Contiguous sections. End is a fraction of the full route, exclusive except at 1. */
export type Section = [end: number, ground: Ground, road: Road]

export function roadKind(highway: string, bikeStreet: boolean): Road {
    if (['motorway', 'trunk', 'primary'].includes(highway)) return 'main'
    if (['secondary', 'tertiary'].includes(highway)) return 'regional'
    if (highway === 'cycleway' || bikeStreet) return 'cycle'
    if (highway === 'track') return 'track'
    if (highway === 'path') return 'path'
    if (['unclassified', 'residential', 'service', 'living_street'].includes(highway)) return 'local'
    return 'unknown'
}

export function groundKind(surface: string, group: string): Ground {
    if (['paving_stones', 'cobblestone', 'sett', 'unhewn_cobblestone'].includes(surface)) return 'blocks'
    if (['gravel', 'fine_gravel', 'pebblestone', 'compacted'].includes(surface)) return 'gravel'
    if (group === 'paved' || surface.startsWith('concrete:')) return 'paved'
    return group === 'unpaved' ? 'natural' : 'unknown'
}
