// Zero-innerHTML QR SVG builder and print-ready corporate door poster PNG generator
import { formatAllowedDaysMY, formatRoomHours } from './time.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const UQR_CDN_URL = 'https://cdn.jsdelivr.net/npm/uqr@0.1.2/+esm';

let cachedEncode = null;

async function getQrEncoder() {
    if (cachedEncode) return cachedEncode;
    try {
        const mod = await import(UQR_CDN_URL);
        if (typeof mod.encode !== 'function') {
            throw new Error('QR encoder export missing');
        }
        cachedEncode = mod.encode;
        return cachedEncode;
    } catch {
        throw new Error('Gagal memuatkan modul QR. Semak sambungan internet anda.');
    }
}

export function buildRoomBookingUrl(roomId) {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', roomId);
    return url.toString();
}

export function isLocalhostUrl(urlStr) {
    try {
        const parsed = new URL(urlStr);
        return (
            parsed.protocol === 'file:' ||
            parsed.hostname === 'localhost' ||
            parsed.hostname === '127.0.0.1' ||
            parsed.hostname === '[::1]'
        );
    } catch {
        return false;
    }
}

function buildMatrixPath(data) {
    const segments = [];
    const size = data.length;
    for (let y = 0; y < size; y += 1) {
        const row = data[y];
        for (let x = 0; x < size; x += 1) {
            if (row[x]) {
                segments.push(`M${x},${y}h1v1h-1z`);
            }
        }
    }
    return segments.join('');
}

export async function createQrSvgElement(text, { darkColor = '#0a3154', lightColor = '#ffffff', size = 216 } = {}) {
    const encode = await getQrEncoder();
    const qr = encode(text, { ecc: 'M', border: 2 });
    const moduleCount = qr.size;

    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('xmlns', SVG_NS);
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', `0 0 ${moduleCount} ${moduleCount}`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', 'Kod QR tempahan bilik');

    const bg = document.createElementNS(SVG_NS, 'rect');
    bg.setAttribute('width', String(moduleCount));
    bg.setAttribute('height', String(moduleCount));
    bg.setAttribute('fill', lightColor);

    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', buildMatrixPath(qr.data));
    path.setAttribute('fill', darkColor);

    svg.append(bg, path);
    return svg;
}

function triggerBlobDownload(blob, filename) {
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function downloadQrSvg(room, targetUrl) {
    const svg = await createQrSvgElement(targetUrl, { size: 512 });
    const serialized = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([`<?xml version="1.0" encoding="UTF-8"?>\n${serialized}`], {
        type: 'image/svg+xml;charset=utf-8',
    });
    triggerBlobDownload(blob, `qr-${room.id}.svg`);
}

function drawRoundedRect(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
}

function wrapCanvasText(ctx, text, maxWidth, maxLines = 2) {
    const words = String(text ?? '').trim().split(/\s+/);
    const lines = [];
    let current = '';

    for (const word of words) {
        const candidate = current ? `${current} ${word}` : word;
        if (ctx.measureText(candidate).width <= maxWidth) {
            current = candidate;
        } else {
            if (current) lines.push(current);
            current = word;
            if (lines.length === maxLines - 1) break;
        }
    }
    if (current && lines.length < maxLines) {
        lines.push(current);
    }
    return lines;
}

// Renders a high-resolution corporate baby-blue/navy door poster PNG directly on canvas
export async function downloadQrPosterPng(room, targetUrl) {
    const encode = await getQrEncoder();
    const qr = encode(targetUrl, { ecc: 'M', border: 2 });

    const W = 1000;
    const H = 1400;
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');

    // Baby-blue corporate backdrop
    const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
    bgGrad.addColorStop(0, '#c4e4fc');
    bgGrad.addColorStop(0.5, '#dff1fe');
    bgGrad.addColorStop(1, '#c4e4fc');
    ctx.fillStyle = bgGrad;
    ctx.fillRect(0, 0, W, H);

    // Outer white poster card
    ctx.save();
    ctx.shadowColor = 'rgba(10, 49, 84, 0.14)';
    ctx.shadowBlur = 32;
    ctx.shadowOffsetY = 12;
    drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 34);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.restore();

    // Clip inner content to card silhouette
    ctx.save();
    drawRoundedRect(ctx, 56, 56, W - 112, H - 112, 34);
    ctx.clip();

    // Ocean navy header band
    const headH = 310;
    const headGrad = ctx.createLinearGradient(56, 56, W - 56, 56 + headH);
    headGrad.addColorStop(0, '#06213a');
    headGrad.addColorStop(0.55, '#0e4a82');
    headGrad.addColorStop(1, '#1462a8');
    ctx.fillStyle = headGrad;
    ctx.fillRect(56, 56, W - 112, headH);

    // Sky-blue accent rule under header
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(56, 56 + headH - 6, W - 112, 6);

    // Room code badge
    ctx.font = '700 26px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const codeText = room.code || room.id.toUpperCase();
    const codeW = Math.max(120, ctx.measureText(codeText).width + 52);
    drawRoundedRect(ctx, (W - codeW) / 2, 102, codeW, 48, 24);
    ctx.fillStyle = 'rgba(125, 211, 252, 0.22)';
    ctx.fill();
    ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(codeText, W / 2, 126);

    // Room name (auto-wrapped up to 2 lines)
    ctx.font = '700 46px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#ffffff';
    const titleLines = wrapCanvasText(ctx, room.name, W - 200, 2);
    const titleStartY = titleLines.length > 1 ? 198 : 224;
    titleLines.forEach((line, idx) => {
        ctx.fillText(line, W / 2, titleStartY + idx * 54);
    });

    // Location & capacity subtitle
    const subParts = [];
    if (room.location) subParts.push(room.location);
    if (room.capacity) subParts.push(`Kapasiti ${room.capacity} orang`);
    ctx.font = '500 24px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#bae6fd';
    ctx.fillText(subParts.join('  ·  ') || 'Sistem Tempahan Bilik', W / 2, 326);

    // QR frame card
    const qrFrameSize = 576;
    const qrFrameX = (W - qrFrameSize) / 2;
    const qrFrameY = 426;
    drawRoundedRect(ctx, qrFrameX, qrFrameY, qrFrameSize, qrFrameSize, 26);
    ctx.fillStyle = '#f2f9ff';
    ctx.fill();
    ctx.strokeStyle = '#b3daf7';
    ctx.lineWidth = 3;
    ctx.stroke();

    // Render crisp integer-aligned QR matrix directly on canvas
    const qrDrawArea = 508;
    const moduleSize = Math.floor(qrDrawArea / qr.size);
    const actualQrPx = moduleSize * qr.size;
    const qrOriginX = Math.floor((W - actualQrPx) / 2);
    const qrOriginY = Math.floor(qrFrameY + (qrFrameSize - actualQrPx) / 2);

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(qrOriginX, qrOriginY, actualQrPx, actualQrPx);

    ctx.fillStyle = '#0a3154';
    for (let y = 0; y < qr.size; y += 1) {
        const row = qr.data[y];
        for (let x = 0; x < qr.size; x += 1) {
            if (row[x]) {
                ctx.fillRect(qrOriginX + x * moduleSize, qrOriginY + y * moduleSize, moduleSize, moduleSize);
            }
        }
    }

    // Call-to-action heading
    ctx.font = '700 32px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#0a3154';
    ctx.fillText('IMBAS KOD QR UNTUK TEMPAHAN', W / 2, 1072);

    ctx.font = '500 24px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#2f5173';
    ctx.fillText('Semak jadual masa nyata & tempah slot terus dari telefon anda', W / 2, 1118);

    // Operating schedule pill
    const scheduleText = `Operasi: ${formatRoomHours(room)}  ·  ${formatAllowedDaysMY(room.allowedDays)}`;
    ctx.font = '600 23px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    const pillW = Math.min(W - 180, ctx.measureText(scheduleText).width + 64);
    drawRoundedRect(ctx, (W - pillW) / 2, 1168, pillW, 56, 28);
    ctx.fillStyle = '#e0f2fe';
    ctx.fill();
    ctx.strokeStyle = '#bae6fd';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.fillStyle = '#0369a1';
    ctx.fillText(scheduleText, W / 2, 1196);

    // Footer URL
    ctx.font = '500 19px Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';
    ctx.fillStyle = '#527394';
    const displayUrl = targetUrl.replace(/^https?:\/\//, '');
    ctx.fillText(displayUrl.length > 68 ? `${displayUrl.slice(0, 65)}...` : displayUrl, W / 2, 1286);

    ctx.restore();

    await new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (!blob) {
                reject(new Error('Gagal menjana fail poster PNG.'));
                return;
            }
            triggerBlobDownload(blob, `poster-qr-${room.id}.png`);
            resolve();
        }, 'image/png');
    });
}