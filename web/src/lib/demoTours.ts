import { summarizeDemoTrack } from './demo'
import type { Point2, Point3 } from './routing'
import type { Tour } from './store'

/** Three realistic Styrian example tours so map, elevation panorama, FTP times, and statistics shine immediately. */
export function buildDemoTours(): Tour[] {
    const schoecklAnchors: Point3[] = [
        [15.4386, 47.0707, 353],
        [15.4312, 47.0928, 368],
        [15.4248, 47.1215, 435],
        [15.4685, 47.1492, 620],
        [15.4892, 47.1815, 725],
        [15.4648, 47.1942, 1122],
        [15.4055, 47.2138, 709],
        [15.3512, 47.1856, 445],
        [15.3372, 47.1362, 392],
        [15.3885, 47.0995, 365],
        [15.4386, 47.0707, 353],
    ]
    const schoecklRoute = summarizeDemoTrack(
        schoecklAnchors,
        [
            [0.18, 'paved', 'cycle'],
            [0.52, 'paved', 'regional'],
            [0.72, 'paved', 'local'],
            [0.86, 'paved', 'regional'],
            [1, 'paved', 'cycle'],
        ],
        0.95,
        0.05,
        0.32,
        0.48,
        0.22,
        0.04,
        [
            { index: 0, name: 'Graz Hauptplatz' },
            { index: 4, name: 'St. Radegund' },
            { index: 5, name: 'Schöcklkreuz' },
            { index: 6, name: 'Semriach' },
            { index: 10, name: 'Graz' },
        ],
    )

    const weinstrasseAnchors: Point3[] = [
        [15.5382, 46.7825, 275],
        [15.5521, 46.7214, 282],
        [15.5875, 46.6962, 435],
        [15.5418, 46.6788, 515],
        [15.4926, 46.6885, 465],
        [15.4512, 46.7212, 345],
        [15.4578, 46.7821, 564],
        [15.4965, 46.7982, 330],
        [15.5382, 46.7825, 275],
    ]
    const weinstrasseRoute = summarizeDemoTrack(
        weinstrasseAnchors,
        [
            [0.16, 'paved', 'local'],
            [0.44, 'gravel', 'track'],
            [0.64, 'paved', 'local'],
            [0.82, 'gravel', 'track'],
            [1, 'paved', 'cycle'],
        ],
        0.54,
        0.46,
        0.18,
        0.62,
        0.1,
        0.02,
        [
            { index: 0, name: 'Leibnitz' },
            { index: 2, name: 'Zieregg' },
            { index: 3, name: 'Sulztal' },
            { index: 6, name: 'Kitzeck im Sausal' },
            { index: 8, name: 'Leibnitz' },
        ],
    )

    const murAnchors: Point3[] = [
        [15.4386, 47.0707, 353],
        [15.4425, 47.0185, 334],
        [15.4865, 46.9632, 322],
        [15.5152, 46.8895, 304],
        [15.5528, 46.9395, 385],
        [15.5245, 46.9922, 412],
        [15.4892, 47.0398, 368],
        [15.4386, 47.0707, 353],
    ]
    const murRoute = summarizeDemoTrack(
        murAnchors,
        [
            [0.48, 'paved', 'cycle'],
            [0.74, 'paved', 'local'],
            [0.88, 'gravel', 'track'],
            [1, 'paved', 'cycle'],
        ],
        0.86,
        0.14,
        0.62,
        0.78,
        0.08,
        0.01,
        [
            { index: 0, name: 'Graz' },
            { index: 3, name: 'Wildon' },
            { index: 5, name: 'Hausmannstätten' },
            { index: 7, name: 'Graz' },
        ],
    )

    return [
        {
            id: 'demo-schoeckl',
            name: 'Schöckl-Runde ab Graz',
            createdAt: '2026-04-12T08:00:00Z',
            updatedAt: '2026-09-20T14:30:00Z',
            typeId: 'huegelig',
            ways: 'quiet',
            fidelity: 55,
            strokes: [schoecklAnchors.map(p => [p[0], p[1]] as Point2)],
            route: schoecklRoute,
            rides: ['2026-05-17', '2026-07-12', '2026-09-20'],
        },
        {
            id: 'demo-weinstrasse',
            name: 'Südsteirische Weinstraße (Gravel)',
            createdAt: '2026-05-03T07:30:00Z',
            updatedAt: '2026-10-04T16:15:00Z',
            typeId: 'gravel',
            ways: 'side',
            fidelity: 55,
            strokes: [weinstrasseAnchors.map(p => [p[0], p[1]] as Point2)],
            route: weinstrasseRoute,
            rides: ['2026-06-07', '2026-08-15', '2026-10-04'],
        },
        {
            id: 'demo-murradweg',
            name: 'Murradweg & Hügelland',
            createdAt: '2026-03-22T09:00:00Z',
            updatedAt: '2026-09-06T12:00:00Z',
            typeId: 'genuss',
            ways: 'bike',
            fidelity: 55,
            strokes: [murAnchors.map(p => [p[0], p[1]] as Point2)],
            route: murRoute,
            rides: ['2026-04-05', '2026-05-24', '2026-07-05', '2026-09-06'],
        },
    ]
}
