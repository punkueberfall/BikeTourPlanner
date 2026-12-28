import { readdirSync, readFileSync } from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { RIDE_TYPES, WAYS } from '../src/lib/rideTypes'

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../src')

function walk(dir: string): string[] {
    const files: string[] = []
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name)
        if (entry.isDirectory()) files.push(...walk(full))
        else if (/\.(ts|tsx)$/.test(entry.name)) files.push(full)
    }
    return files
}

function importsOf(file: string): string[] {
    const text = readFileSync(file, 'utf8')
    const out: string[] = []
    for (const m of text.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) out.push(m[1])
    for (const m of text.matchAll(/import\(\s*['"]([^'"]+)['"]\s*\)/g)) out.push(m[1])
    return out
}

describe('architecture boundaries', () => {
    const allFiles = walk(SRC)

    it('keeps web/src/lib free of React, UI, and MapLibre imports', () => {
        const libFiles = allFiles.filter(f => relative(SRC, f).replace(/\\/g, '/').startsWith('lib/'))
        expect(libFiles.length).toBeGreaterThan(5)
        for (const file of libFiles) {
            const rel = relative(SRC, file).replace(/\\/g, '/')
            for (const spec of importsOf(file)) {
                expect(spec, `${rel} must not import ${spec}`).not.toMatch(
                    /^(react|react-dom|maplibre-gl|lucide-react)/,
                )
                expect(spec, `${rel} must not import UI layer`).not.toMatch(/(^|\/)ui(\/|$)/)
                expect(spec, `${rel} must not import usePlanner or App`).not.toMatch(/(usePlanner|App)$/)
            }
        }
    })

    it('keeps lib independent of the app hooks and the UI independent of persistence hooks', () => {
        for (const file of allFiles) {
            const rel = relative(SRC, file).replace(/\\/g, '/')
            const layer = rel.startsWith('lib/') ? /(^|\/)use[A-Z]\w*$/ : /(^|\/)(App|useTours|useSync|useToasts)$/
            if (!rel.startsWith('lib/') && !rel.startsWith('ui/')) continue
            for (const spec of importsOf(file)) expect(spec, `${rel} must not import ${spec}`).not.toMatch(layer)
        }
    })

    it('leaves tour writes, sync and account changes out of App.tsx', () => {
        const app = readFileSync(join(SRC, 'App.tsx'), 'utf8')
        expect(app).not.toMatch(
            /\b(changeTours|loadTours|saveDeletedTours|saveRiderUpdatedAt|saveSyncUser|syncWithServer|mergeSync)\b/,
        )
    })

    it('has zero circular imports across web/src', () => {
        const byPath = new Map<string, string[]>()
        const resolveLocal = (from: string, spec: string): string | null => {
            if (!spec.startsWith('.')) return null
            const base = resolve(dirname(from), spec)
            for (const cand of [base, `${base}.ts`, `${base}.tsx`, join(base, 'index.ts'), join(base, 'index.tsx')]) {
                if (allFiles.includes(cand)) return cand
            }
            return null
        }
        for (const file of allFiles) {
            const deps = importsOf(file)
                .map(s => resolveLocal(file, s))
                .filter((x): x is string => x !== null)
            byPath.set(file, deps)
        }
        const state = new Map<string, 1 | 2>()
        const cycles: string[] = []
        const dfs = (node: string, stack: string[]) => {
            state.set(node, 1)
            for (const dep of byPath.get(node) ?? []) {
                if (state.get(dep) === 1) {
                    const cycle = [...stack.slice(stack.indexOf(dep)), dep].map(f =>
                        relative(SRC, f).replace(/\\/g, '/'),
                    )
                    cycles.push(cycle.join(' -> '))
                } else if (!state.has(dep)) {
                    dfs(dep, [...stack, dep])
                }
            }
            state.set(node, 2)
        }
        for (const file of allFiles) if (!state.has(file)) dfs(file, [file])
        expect(cycles).toEqual([])
    })

    it('keeps rideTypes and ways cost factors finite and non-negative', () => {
        for (const t of RIDE_TYPES) {
            expect(t.effort).toBeGreaterThan(0)
            expect(t.effort).toBeLessThanOrEqual(1)
            expect(t.crr).toBeGreaterThan(0)
            for (const v of Object.values(t.costs)) expect(Number.isFinite(v) && v >= 0).toBe(true)
        }
        for (const w of WAYS) {
            for (const v of Object.values(w.costs)) expect(Number.isFinite(v) && v >= 0).toBe(true)
        }
    })
})
