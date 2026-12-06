// Formula-injection-safe CSV exporter for Admin records
import { formatDateMY, getTodayISO } from './time.js';

const FORMULA_PREFIX = /^[=+\-@\t\r]/;

function sanitizeCsvCell(value) {
    let str = String(value ?? '').replace(/\r?\n/g, ' ').trim();
    // Neutralize Excel/Sheets formula injection payloads
    if (FORMULA_PREFIX.test(str)) {
        str = `'${str}`;
    }
    return `"${str.replace(/"/g, '""')}"`;
}

export function exportBookingsToCsv(bookings) {
    const headers = [
        'Bilik / Ruang',
        'Tarikh',
        'Masa Mula',
        'Masa Tamat',
        'Nama Pemohon',
        'Jabatan / Unit',
        'Tujuan Mesyuarat',
    ];

    const rows = bookings.map((item) => [
        item.roomName || 'Bilik Mesyuarat Utama',
        formatDateMY(item.tarikh),
        item.masaMula,
        item.masaTamat,
        item.nama,
        item.jabatan,
        item.tujuan,
    ]);

    const csvLines = [
        headers.map(sanitizeCsvCell).join(','),
        ...rows.map((row) => row.map(sanitizeCsvCell).join(',')),
    ];

    // Prefix UTF-8 BOM so Microsoft Excel renders characters cleanly
    const blob = new Blob([`\uFEFF${csvLines.join('\r\n')}`], {
        type: 'text/csv;charset=utf-8;',
    });

    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `jadual-bilik-${getTodayISO()}.csv`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}