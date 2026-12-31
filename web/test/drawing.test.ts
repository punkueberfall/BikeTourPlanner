// @vitest-environment jsdom
import type { Map as MapLibre } from 'maplibre-gl'
import { afterEach, expect, it, vi } from 'vitest'
import type { Point2, Point3 } from '../src/lib/routing'
import type { Stroke } from '../src/lib/sketch'
import { attachDrawing } from '../src/ui/map/drawing'

let stop: () => void
afterEach(() => stop())

function setup(strokes: Stroke[] = [], route: Point3[] | null = null, pattern?: number, radius = Infinity) {
    const texture = { preview: vi.fn(), select: vi.fn() }
    const canvas = document.createElement('canvas')
    const hover = vi.fn()
    const map = {
        getCanvasContainer: () => canvas,
        getCanvas: () => canvas,
        getSource: (id: string) => (id === 'route-hover' ? { setData: hover } : undefined),
        getLayer: (id: string) => id === 'texture-hit' && pattern !== undefined,
        queryRenderedFeatures: ([, y]: Point2) => (Math.abs(y) <= radius ? [{ properties: { pattern } }] : []),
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
    const onReopen = vi.fn()
    const drawing = {
        mode: 'draw' as const,
        strokes,
        route,
        onStroke,
        onMovePoint,
        onRemovePoint,
        onReopen,
        onTap: vi.fn(),
        onSelect: vi.fn(),
    }
    stop = attachDrawing(
        map,
        { current: true },
        {
            current: drawing,
        },
        { current: pattern === undefined ? null : texture },
    )
    function send(event: string, x: number, y = 0, pointerType = 'mouse', pointerId = 1) {
        const target = event === 'down' ? canvas : window
        target.dispatchEvent(new PointerEvent('pointer' + event, { clientX: x, clientY: y, pointerType, pointerId }))
    }
    return { drawing, onReopen, texture, send, onStroke, onMovePoint, onRemovePoint, hover }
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
    const { send, onMovePoint } = setup([[[0, 0]], [[0.01, 0]], [[0.02, 0]]])
    for (const x of [100, 200]) {
        send('down', x)
        send('move', 8)
        send('up', 8)
    }
    expect(onMovePoint.mock.calls).toEqual([
        [1, [0.0008, 0]],
        [2, [0, 0]],
    ])
})

it('preserves start removal on a two-point route', () => {
    const { send, onRemovePoint } = setup([[[0, 0]], [[0.01, 0]]])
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

const openLoop: Stroke[] = [[[0, 0]], [[0.01, 0]], [[0.01, 0.01]]]
it.each([
    ['mouse', 0],
    ['mouse', 17],
    ['touch', 0],
    ['touch', 35],
] as const)('closes on a %s tap %i pixels from the start without dragging', (type, x) => {
    const { send, onStroke, onRemovePoint } = setup(openLoop)
    send('down', x, 0, type)
    send('up', x, 0, type)
    expect(onStroke.mock.calls).toEqual([[[[0, 0]]]])
    expect(onRemovePoint).not.toHaveBeenCalled()
})

it('closes a freehand line when tapping the offset road pin', () => {
    const { send, onStroke } = setup(
        [
            [
                [0, 0],
                [0.01, 0],
                [0.01, 0.01],
            ],
        ],
        [
            [0.005, 0, 10],
            [0.01, 0.01, 10],
        ],
    )
    send('down', 50)
    send('up', 50)
    expect(onStroke).toHaveBeenCalledWith([[0, 0]])
})

it('reopens a loop on a second tap and respects other waypoint hits', () => {
    const { send, onStroke, onRemovePoint } = setup([...openLoop, [[0, 0]]])
    send('down', 0)
    send('up', 0)
    expect(onRemovePoint).toHaveBeenCalledWith(3)
    expect(onStroke).not.toHaveBeenCalled()
})

it('keeps new points outside the snap area and allows removal of adjacent stops', () => {
    const { send, onStroke, onRemovePoint } = setup([...openLoop, [[0.0016, 0]]])
    send('down', 16)
    send('up', 16)
    expect(onRemovePoint).toHaveBeenCalledWith(3)
    send('down', -30)
    send('up', -30)
    expect(onStroke.mock.calls).toEqual([[[[-0.003, 0]]]])
})

it('closes even when zoomed out to a compact loop', () => {
    const { send, onStroke } = setup([[[0, 0]], [[0.004, 0]], [[0.004, 0.004]]])
    send('down', 0, 0, 'touch')
    send('up', 0, 0, 'touch')
    expect(onStroke).toHaveBeenCalledWith([[0, 0]])
})

it('taps a solid section without adding a waypoint and still prioritises loop closure and removal', () => {
    const { texture, send, onStroke, onRemovePoint } = setup(openLoop, null, 0)
    for (const x of [50, 0, 100]) {
        send('down', x, 0, 'touch')
        send('up', x, 0, 'touch')
    }
    expect(texture.select.mock.calls).toEqual([[0]])
    expect(onStroke.mock.calls).toEqual([[[[0, 0]]]])
    expect(onRemovePoint.mock.calls).toEqual([[1]])
})

it('does not pin a section on drag or pointer cancellation', () => {
    const { texture, send, onStroke } = setup([], null, 2)
    send('down', 0)
    send('move', 100)
    send('up', 100)
    send('down', 100)
    send('cancel', 100)
    expect(texture.select).not.toHaveBeenCalled()
    expect(onStroke).toHaveBeenCalledTimes(1)
})

it.each(['undo', 'reorder'])('cancels a held point after %s', change => {
    const { drawing, send, onRemovePoint, onMovePoint, onStroke } = setup(openLoop)
    send('down', 100, 100)
    drawing.strokes = change === 'undo' ? openLoop.slice(0, 2) : [...openLoop].reverse()
    send('up', 100, 100)
    expect(onRemovePoint).not.toHaveBeenCalled()
    expect(onMovePoint).not.toHaveBeenCalled()
    expect(onStroke).not.toHaveBeenCalled()
})
it('reopens a single freehand loop without erasing its shape', () => {
    const line: Stroke = [
        [0, 0],
        [0.01, 0],
        [0.01, 0.01],
        [0, 0],
    ]
    const { send, onRemovePoint, onReopen } = setup(
        [line],
        line.map(([x, y]) => [x, y, 1]),
    )
    send('down', 0)
    send('up', 0)
    expect(onRemovePoint).not.toHaveBeenCalled()
    expect(onReopen).toHaveBeenCalledWith(line.slice(0, -1))
    expect(line).toHaveLength(4)
})
it.each([0, 9, 14, 15])('retains the initial pattern with %i px of finger drift only for taps', dy => {
    const { send, texture, onStroke } = setup(openLoop, null, 1, 7)
    send('down', 50, 0, 'touch')
    send('move', 50, dy, 'touch')
    send('up', 50, dy, 'touch')
    expect(texture.select).toHaveBeenCalledTimes(dy <= 14 ? 1 : 0)
    expect(onStroke).toHaveBeenCalledTimes(dy <= 14 ? 0 : 1)
})
