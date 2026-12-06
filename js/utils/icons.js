// Pure SVG icon factory using createElementNS to avoid innerHTML
const SVG_NS = 'http://www.w3.org/2000/svg';

const ICON_PATHS = {
    calendar: [
        { tag: 'rect', attrs: { x: '3', y: '4', width: '18', height: '18', rx: '2' } },
        { tag: 'line', attrs: { x1: '16', y1: '2', x2: '16', y2: '6' } },
        { tag: 'line', attrs: { x1: '8', y1: '2', x2: '8', y2: '6' } },
        { tag: 'line', attrs: { x1: '3', y1: '10', x2: '21', y2: '10' } },
    ],
    clock: [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
        { tag: 'polyline', attrs: { points: '12 6 12 12 16 14' } },
    ],
    trash: [
        { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
        { tag: 'path', attrs: { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' } },
        { tag: 'path', attrs: { d: 'M10 11v6' } },
        { tag: 'path', attrs: { d: 'M14 11v6' } },
        { tag: 'path', attrs: { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' } },
    ],
    checkCircle: [
        { tag: 'path', attrs: { d: 'M22 11.08V12a10 10 0 1 1-5.93-9.14' } },
        { tag: 'polyline', attrs: { points: '22 4 12 14.01 9 11.01' } },
    ],
    alertCircle: [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
        { tag: 'line', attrs: { x1: '12', y1: '8', x2: '12', y2: '12' } },
        { tag: 'line', attrs: { x1: '12', y1: '16', x2: '12.01', y2: '16' } },
    ],
    info: [
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '10' } },
        { tag: 'line', attrs: { x1: '12', y1: '16', x2: '12', y2: '12' } },
        { tag: 'line', attrs: { x1: '12', y1: '8', x2: '12.01', y2: '8' } },
    ],
    inbox: [
        { tag: 'polyline', attrs: { points: '22 12 16 12 14 15 10 15 8 12 2 12' } },
        { tag: 'path', attrs: { d: 'M5.45 5.11 2 12v6a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2v-6l-3.45-6.89A2 2 0 0 0 16.76 4H7.24a2 2 0 0 0-1.79 1.11z' } },
    ],
    close: [
        { tag: 'line', attrs: { x1: '18', y1: '6', x2: '6', y2: '18' } },
        { tag: 'line', attrs: { x1: '6', y1: '6', x2: '18', y2: '18' } },
    ],
    eye: [
        { tag: 'path', attrs: { d: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z' } },
        { tag: 'circle', attrs: { cx: '12', cy: '12', r: '3' } },
    ],
    eyeOff: [
        { tag: 'path', attrs: { d: 'M17.94 17.94A10.07 10.07 0 0 1 12 20c-7 0-11-8-11-8a18.45 18.45 0 0 1 5.06-5.94' } },
        { tag: 'path', attrs: { d: 'M9.9 4.24A9.12 9.12 0 0 1 12 4c7 0 11 8 11 8a18.5 18.5 0 0 1-2.16 3.19' } },
        { tag: 'line', attrs: { x1: '1', y1: '1', x2: '23', y2: '23' } },
    ],
    qr: [
        { tag: 'rect', attrs: { x: '3', y: '3', width: '7', height: '7' } },
        { tag: 'rect', attrs: { x: '14', y: '3', width: '7', height: '7' } },
        { tag: 'rect', attrs: { x: '3', y: '14', width: '7', height: '7' } },
        { tag: 'path', attrs: { d: 'M14 14h3v3h-3z' } },
        { tag: 'path', attrs: { d: 'M20 14v3' } },
        { tag: 'path', attrs: { d: 'M14 20h7' } },
    ],
    edit: [
        { tag: 'path', attrs: { d: 'M11 4H4a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7' } },
        { tag: 'path', attrs: { d: 'M18.5 2.5a2.121 2.121 0 0 1 3 3L12 15l-4 1 1-4 9.5-9.5z' } },
    ],
    door: [
        { tag: 'path', attrs: { d: 'M13 4h3a2 2 0 0 1 2 2v14' } },
        { tag: 'path', attrs: { d: 'M2 20h3' } },
        { tag: 'path', attrs: { d: 'M13 20h9' } },
        { tag: 'path', attrs: { d: 'M10 12v.01' } },
        { tag: 'path', attrs: { d: 'M13 4.562v16.157a1 1 0 0 1-1.242.97L5 20V5.562a2 2 0 0 1 1.515-1.94l4-1A2 2 0 0 1 13 4.561Z' } },
    ],
};

export function createSvgIcon(name, size = 16) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const primitives = ICON_PATHS[name] || [];
    for (const item of primitives) {
        const el = document.createElementNS(SVG_NS, item.tag);
        for (const [key, value] of Object.entries(item.attrs)) {
            el.setAttribute(key, value);
        }
        svg.appendChild(el);
    }

    return svg;
}