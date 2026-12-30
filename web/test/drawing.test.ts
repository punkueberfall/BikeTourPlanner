// @vitest-environment jsdom
import type { Map as MapLibre } from 'maplibre-gl'
import { afterEach, expect, it, vi } from 'vitest'
import type { Point2, Point3 } from '../src/lib/routing'
import type { Stroke } from '../src/lib/sketch'
import { attachDrawing } from '../src/ui/map/drawing'

let stop: () => void
afterEach(() => stop())

function setup(strokes: Stroke[] = [], route: Point3[] | null = null) {
    const canvas = document.createElement('canvas')
    const hover = vi.fn()
    const map = {
        getCanvasContainer: () => canvas,
        getCanvas: () => canvas,
        getSource: (id: string) => (id === 'route-hover' ? { setData: hover } : undefined),
        getLayer: () => undefined,
        dragPan: { enable: vi.fn(), disable: vi.fn() },
        project: ([lng, lat]: Point2) => ({
            x: lng * 10000,
            y: lat * 10000,
            dist: (p: { x: number; y: number }) => Math.hypot(lng * 10000 - p.x, lat * 10000 - p.y),
        }),
        unproject: ([x, y]: number[]) => ({ lng: x / 10000, lat: y / 10000 }),
    } as unknown as MapLibre
    const onStroke = vi.fn()
    const onMovePoint = vi.fn()
    const onRemovePoint = vi.fn()
    stop = attachDrawing(
        map,
        { current: true },
        {
            current: {
                mode: 'draw',
                strokes,
                route,
                onStroke,
                onMovePoint,
                onRemovePoint,
                onTap: vi.fn(),
                onSelect: vi.fn(),
            },
        },
    )
    function send(event: string, x: number, y = 0, pointerType = 'mouse', pointerId = 1) {
        const target = event === 'down' ? canvas : window
        target.dispatchEvent(new PointerEvent('pointer' + event, { clientX: x, clientY: y, pointerType, pointerId }))
    }
    return { send, onStroke, onMovePoint, onRemovePoint, hover }
}

it('previews and closes one continuous touch stroke without keeping jitter near the start', () => {
    const { send, onStroke, hover } = setup()
    send('down', 0, 0, 'touch')
    send('move', 100, 0, 'touch')
    send('move', 100, 100, 'touch')
    send('move', 20, 0, 'touch')
    expect(hover.mock.lastCall?.[0].features[0].properties.snapped).toBe(true)
    send('move', 18, 0, 'touch')
    send('up', 17, 0, 'touch')
    expect(onStroke).toHaveBeenCalledWith([
        [0, 0],
        [0.01, 0],
        [0.01, 0.01],
        [0, 0],
    ])
    expect(hover.mock.lastCall?.[0].features).toEqual([])
})

it('uses the release position at the road pin but saves the original start across strokes', () => {
    const { send, onStroke } = setup(
        [
            [
                [0, 0],
                [0.01, 0],
            ],
        ],
        [
            [0.003, 0, 10],
            [0.01, 0, 20],
        ],
    )
    send('down', 100)
    send('move', 100, 100)
    send('up', 32)
    expect(onStroke.mock.lastCall?.[0].at(-1)).toEqual([0, 0])
})

it('releases the preview when drawing past the start and keeps the narrower mouse radius', () => {
    const { send, onStroke, hover } = setup()
    send('down', 0)
    send('move', 100)
    send('move', 5)
    send('move', -20)
    expect(hover.mock.lastCall?.[0].features).toEqual([])
    send('up', -20)
    expect(onStroke.mock.lastCall?.[0].at(-1)).toEqual([-0.002, 0])
})

it('only snaps a moved final waypoint with an intermediate stop', () => {
    const { send, onMovePoint, onRemovePoint } = setup([[[0, 0]], [[0.01, 0]], [[0.02, 0]]])
    for (const x of [100, 200]) {
        send('down', x)
        send('move', 8)
        send('up', 8)
    }
    expect(onMovePoint.mock.calls).toEqual([
        [1, [0.0008, 0]],
        [2, [0, 0]],
    ])
    send('down', 0)
    send('up', 0)
    expect(onRemovePoint).toHaveBeenCalledWith(0)
})

it('does not collapse a short mark or commit a two-finger pan', () => {
    const { send, onStroke } = setup()
    send('down', 0)
    send('move', 9)
    send('up', 9)
    expect(onStroke).toHaveBeenCalledWith([
        [0, 0],
        [0.0009, 0],
    ])
    send('down', 0, 0, 'touch')
    send('move', 100, 0, 'touch')
    send('move', 10, 0, 'touch')
    send('down', 50, 0, 'touch', 2)
    send('up', 50, 0, 'touch', 2)
    send('up', 10, 0, 'touch')
    expect(onStroke).toHaveBeenCalledTimes(1)
})
