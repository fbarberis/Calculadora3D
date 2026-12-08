(function (global) {
    'use strict';

    // Densidades aproximadas en g/cm³ por material (usadas solo si el G-code no trae el peso en gramos)
    const MATERIAL_DENSITIES = {
        PLA: 1.24,
        'PLA+': 1.24,
        PETG: 1.27,
        ABS: 1.04,
        ASA: 1.07,
        TPU: 1.21,
        TPE: 1.18,
        PA: 1.14,
        NYLON: 1.14,
        PC: 1.20,
        HIPS: 1.04,
        PVA: 1.23,
        PP: 0.90,
        PCTG: 1.23
    };

    const DEFAULT_DIAMETER_MM = 1.75;
    const DEFAULT_DENSITY_G_CM3 = 1.24;

    function parseDurationToSeconds(raw) {
        if (raw == null) return 0;
        const text = String(raw).trim();
        if (!text) return 0;

        const hmsMatch = text.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/);
        if (hmsMatch) {
            return (
                parseInt(hmsMatch[1], 10) * 3600 +
                parseInt(hmsMatch[2], 10) * 60 +
                parseInt(hmsMatch[3], 10)
            );
        }

        if (/^\d+(?:\.\d+)?$/.test(text)) {
            return Math.round(parseFloat(text));
        }

        let total = 0;
        let matchedAny = false;

        const dayMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:days?|días?|dias?|d)(?![a-z])/i);
        const hourMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:hours?|horas?|hrs?|h)(?![a-z])/i);
        const minMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:minutes?|minutos?|mins?|m)(?![a-z])/i);
        const secMatch = text.match(/(\d+(?:\.\d+)?)\s*(?:seconds?|segundos?|secs?|s)(?![a-z])/i);

        if (dayMatch) {
            total += parseFloat(dayMatch[1]) * 86400;
            matchedAny = true;
        }
        if (hourMatch) {
            total += parseFloat(hourMatch[1]) * 3600;
            matchedAny = true;
        }
        if (minMatch) {
            total += parseFloat(minMatch[1]) * 60;
            matchedAny = true;
        }
        if (secMatch) {
            total += parseFloat(secMatch[1]);
            matchedAny = true;
        }

        return matchedAny ? Math.round(total) : 0;
    }

    function sumNumericList(raw) {
        if (!raw) return 0;
        const cleaned = String(raw).replace(/[\[\]]/g, '');
        const parts = cleaned.split(/[,;]/);
        let sum = 0;
        let found = false;

        for (const part of parts) {
            const m = part.match(/-?\d+(?:\.\d+)?/);
            if (m) {
                const val = parseFloat(m[0]);
                if (Number.isFinite(val) && val > 0) {
                    sum += val;
                    found = true;
                }
            }
        }
        return found ? sum : 0;
    }

    const BAMBU_MODEL_IDS = {
        N1: 'Bambu Lab A1 mini',
        N2S: 'Bambu Lab A1',
        C11: 'Bambu Lab P1P',
        C12: 'Bambu Lab P1S',
        'BL-P001': 'Bambu Lab X1 Carbon',
        C13: 'Bambu Lab X1E',
        O1D: 'Bambu Lab H2D'
    };

    function cleanPrinterName(raw) {
        if (!raw) return '';
        return String(raw)
            .replace(/^["']|["']$/g, '')
            .replace(/\s+\d+(?:\.\d+)?\s*mm?\s*nozzle.*$/i, '')
            .replace(/\s+\d+(?:\.\d+)?\s*nozzle.*$/i, '')
            .trim();
    }

    function detectSlicer(lines) {
        const patterns = [
            { name: 'OrcaSlicer', regex: /OrcaSlicer/i },
            { name: 'Bambu Studio', regex: /BambuStudio|Bambu Studio/i },
            { name: 'PrusaSlicer', regex: /PrusaSlicer/i },
            { name: 'SuperSlicer', regex: /SuperSlicer/i },
            { name: 'Creality Print', regex: /Creality[\s_]?Print/i },
            { name: 'Creality Slicer', regex: /Creality[\s_]?Slicer/i },
            { name: 'Cura', regex: /Cura_SteamEngine|Generated with Cura|UltiMaker Cura/i },
            { name: 'Simplify3D', regex: /Simplify3D/i },
            { name: 'ideaMaker', regex: /ideaMaker/i },
            { name: 'QIDI Studio', regex: /QIDIStudio|QIDI\s*Slicer/i },
            { name: 'Anycubic Slicer', regex: /AnycubicSlicer/i },
            { name: 'Elegoo Slicer', regex: /ElegooSlicer/i },
            { name: 'FlashPrint', regex: /FlashPrint/i },
            { name: 'Kiri:Moto', regex: /Kiri:Moto/i },
            { name: 'Slic3r', regex: /\bSlic3r\b/i }
        ];

        for (const line of lines) {
            if (!line.startsWith(';')) continue;
            for (const { name, regex } of patterns) {
                if (regex.test(line)) {
                    return name;
                }
            }
        }
        return 'Desconocido';
    }

    function cleanFileName(fileName) {
        if (!fileName) return '';
        return String(fileName)
            .replace(/\.gcode\.3mf$/i, '')
            .replace(/\.(gcode|gco|g|3mf)$/i, '')
            .replace(/_id_\d+_copy_\d+$/, '')
            .trim();
    }

    function getDensityForMaterial(materialType) {
        if (!materialType) return DEFAULT_DENSITY_G_CM3;
        const normalized = materialType.toUpperCase().trim();
        for (const [key, density] of Object.entries(MATERIAL_DENSITIES)) {
            if (normalized === key || normalized.startsWith(key + ' ') || normalized.startsWith(key + '-')) {
                return density;
            }
        }
        return DEFAULT_DENSITY_G_CM3;
    }

    /**
     * Extrae la miniatura embebida de mayor resolución (PNG o JPG) de los comentarios G-code.
     * Soporta PrusaSlicer, OrcaSlicer, Bambu Studio, SuperSlicer, Creality Print, Cura plugin, etc.
     */
    function extractEmbeddedThumbnail(lines) {
        const thumbnails = [];
        let current = null;

        for (let i = 0; i < lines.length; i++) {
            const trimmed = lines[i].trim();
            if (!trimmed.startsWith(';')) {
                if (current) current = null;
                continue;
            }

            const comment = trimmed.slice(1).trim();

            if (!current) {
                // Formatos:
                // "; thumbnail begin 300x300 12345"
                // "; thumbnail_JPG begin 300x300 12345"
                // "; png begin 300x300 12345" / "; jpg begin 300x300 12345"
                const beginMatch = comment.match(
                    /^(thumbnail(?:_(jpg|jpeg|png|qoi))?|png|jpg|jpeg)\s+begin\s+(\d+)x(\d+)/i
                );
                if (beginMatch) {
                    const tag = beginMatch[1].toLowerCase();
                    const subFmt = (beginMatch[2] || '').toLowerCase();
                    // Ignorar QOI (los navegadores no lo decodifican nativamente)
                    if (subFmt === 'qoi') continue;

                    const isJpg = tag.includes('jpg') || tag.includes('jpeg') || subFmt === 'jpg' || subFmt === 'jpeg';
                    const width = parseInt(beginMatch[3], 10) || 0;
                    const height = parseInt(beginMatch[4], 10) || 0;

                    current = {
                        mime: isJpg ? 'image/jpeg' : 'image/png',
                        width,
                        height,
                        chunks: []
                    };
                }
            } else {
                if (/^(?:thumbnail(?:_(?:jpg|jpeg|png|qoi))?|png|jpg|jpeg)\s+end/i.test(comment)) {
                    const base64 = current.chunks.join('').replace(/\s+/g, '');
                    if (base64.length > 32) {
                        // Detectar MIME real por firma base64 si aplica (iVBOR = PNG, /9j/ = JPEG)
                        let mime = current.mime;
                        if (base64.startsWith('iVBOR')) mime = 'image/png';
                        else if (base64.startsWith('/9j/')) mime = 'image/jpeg';

                        thumbnails.push({
                            dataUrl: `data:${mime};base64,${base64}`,
                            width: current.width,
                            height: current.height,
                            area: current.width * current.height,
                            source: 'embedded'
                        });
                    }
                    current = null;
                } else {
                    current.chunks.push(comment);
                }
            }
        }

        if (thumbnails.length === 0) return null;
        thumbnails.sort((a, b) => b.area - a.area || b.dataUrl.length - a.dataUrl.length);
        return thumbnails[0];
    }

    /**
     * Extrae segmentos de extrusión (X, Y, Z) para generar una vista previa 3D isométrica
     * y calcular las dimensiones aproximadas del modelo en mm.
     */
    function extractToolpathGeometry(content, maxSegments = 22000) {
        const lines = content.split(/\r?\n/);
        let absXYZ = true;
        let absE = true;
        let x = 0;
        let y = 0;
        let z = 0;
        let e = 0;

        let minX = Infinity;
        let maxX = -Infinity;
        let minY = Infinity;
        let maxY = -Infinity;
        let minZ = Infinity;
        let maxZ = -Infinity;

        const rawSegments = [];

        for (let i = 0; i < lines.length; i++) {
            const raw = lines[i];
            if (!raw || raw[0] === ';') continue;

            const commentIdx = raw.indexOf(';');
            const cmdLine = (commentIdx >= 0 ? raw.slice(0, commentIdx) : raw).trim();
            if (!cmdLine) continue;

            const code = cmdLine.split(/\s+/)[0].toUpperCase();

            if (code === 'G90') {
                absXYZ = true;
                continue;
            }
            if (code === 'G91') {
                absXYZ = false;
                continue;
            }
            if (code === 'M82') {
                absE = true;
                continue;
            }
            if (code === 'M83') {
                absE = false;
                continue;
            }
            if (code === 'G92') {
                const em = cmdLine.match(/E(-?\d+(?:\.\d+)?)/i);
                if (em) e = parseFloat(em[1]);
                continue;
            }

            if (code !== 'G0' && code !== 'G1') continue;

            const xm = cmdLine.match(/X(-?\d+(?:\.\d+)?)/i);
            const ym = cmdLine.match(/Y(-?\d+(?:\.\d+)?)/i);
            const zm = cmdLine.match(/Z(-?\d+(?:\.\d+)?)/i);
            const em = cmdLine.match(/E(-?\d+(?:\.\d+)?)/i);

            const nx = xm ? (absXYZ ? parseFloat(xm[1]) : x + parseFloat(xm[1])) : x;
            const ny = ym ? (absXYZ ? parseFloat(ym[1]) : y + parseFloat(ym[1])) : y;
            const nz = zm ? (absXYZ ? parseFloat(zm[1]) : z + parseFloat(zm[1])) : z;

            let isExtruding = false;
            let ne = e;
            if (em) {
                const ev = parseFloat(em[1]);
                if (absE) {
                    isExtruding = ev > e + 0.00001;
                    ne = ev;
                } else {
                    isExtruding = ev > 0.00001;
                    ne = e + ev;
                }
            }

            if (isExtruding && (nx !== x || ny !== y || nz !== z)) {
                rawSegments.push([x, y, z, nx, ny, nz]);
                if (x < minX) minX = x;
                if (nx < minX) minX = nx;
                if (x > maxX) maxX = x;
                if (nx > maxX) maxX = nx;
                if (y < minY) minY = y;
                if (ny < minY) minY = ny;
                if (y > maxY) maxY = y;
                if (ny > maxY) maxY = ny;
                if (z < minZ) minZ = z;
                if (nz < minZ) minZ = nz;
                if (z > maxZ) maxZ = z;
                if (nz > maxZ) maxZ = nz;
            }

            x = nx;
            y = ny;
            z = nz;
            e = ne;
        }

        if (rawSegments.length === 0) return null;

        // Submuestreo uniforme si hay demasiados segmentos para mantener render rápido
        let segments = rawSegments;
        if (rawSegments.length > maxSegments) {
            const step = rawSegments.length / maxSegments;
            segments = [];
            for (let idx = 0; idx < maxSegments; idx++) {
                segments.push(rawSegments[Math.floor(idx * step)]);
            }
        }

        return {
            segments,
            bounds: { minX, maxX, minY, maxY, minZ, maxZ },
            dimensions: {
                x: Math.max(0, maxX - minX),
                y: Math.max(0, maxY - minY),
                z: Math.max(0, maxZ - minZ)
            }
        };
    }

    /**
     * Dibuja la geometría 3D en un <canvas> dado con ángulos de órbita y zoom interactivos.
     */
    function drawToolpathOnCanvas(canvas, geometry, viewState = {}) {
        if (!canvas || !geometry || !geometry.segments || geometry.segments.length === 0) return false;
        const ctx = canvas.getContext('2d');
        if (!ctx) return false;

        const width = canvas.width;
        const height = canvas.height;
        const yaw = Number.isFinite(viewState.yaw) ? viewState.yaw : Math.PI / 4; // 45°
        const pitch = Number.isFinite(viewState.pitch) ? viewState.pitch : 0.55; // ~31°
        const zoom = Number.isFinite(viewState.zoom) ? Math.max(0.4, Math.min(3.5, viewState.zoom)) : 1;

        // Fondo oscuro estilizado
        const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
        bgGrad.addColorStop(0, '#0b1222');
        bgGrad.addColorStop(1, '#172033');
        ctx.fillStyle = bgGrad;
        ctx.fillRect(0, 0, width, height);

        const { minX, maxX, minY, maxY, minZ, maxZ } = geometry.bounds;
        const cx = (minX + maxX) / 2;
        const cy = (minY + maxY) / 2;
        const cz = (minZ + maxZ) / 2;
        const zSpan = Math.max(0.01, maxZ - minZ);

        const cosY = Math.cos(yaw);
        const sinY = Math.sin(yaw);
        const cosP = Math.cos(pitch);
        const sinP = Math.sin(pitch);

        const project = (px, py, pz) => {
            const dx = px - cx;
            const dy = py - cy;
            const dz = pz - cz;
            // Rotación en Z (yaw) luego inclinación en X (pitch)
            const rx = dx * cosY - dy * sinY;
            const ry = dx * sinY + dy * cosY;
            const u = rx;
            const v = ry * sinP - dz * cosP;
            const depth = ry * cosP + dz * sinP;
            return { u, v, depth };
        };

        const padXY = Math.max(8, Math.max(maxX - minX, maxY - minY) * 0.14);
        const baseRadius = Math.max(
            10,
            Math.hypot(maxX - minX + padXY * 2, maxY - minY + padXY * 2, maxZ - minZ) * 0.52
        );
        const margin = 38;
        const scale = (Math.min(width - margin * 2, height - margin * 2) / (baseRadius * 2)) * zoom;
        const offsetX = width / 2;
        const offsetY = height / 2;

        const toScreen = (px, py, pz) => {
            const p = project(px, py, pz);
            return [p.u * scale + offsetX, p.v * scale + offsetY];
        };

        // Grilla de cama de impresión en Z = minZ
        const gMinX = minX - padXY;
        const gMaxX = maxX + padXY;
        const gMinY = minY - padXY;
        const gMaxY = maxY + padXY;
        const gridSteps = 8;

        ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        for (let i = 0; i <= gridSteps; i++) {
            const t = i / gridSteps;
            const gx = gMinX + (gMaxX - gMinX) * t;
            const [x1, y1] = toScreen(gx, gMinY, minZ);
            const [x2, y2] = toScreen(gx, gMaxY, minZ);
            ctx.moveTo(x1, y1);
            ctx.lineTo(x2, y2);

            const gy = gMinY + (gMaxY - gMinY) * t;
            const [x3, y3] = toScreen(gMinX, gy, minZ);
            const [x4, y4] = toScreen(gMaxX, gy, minZ);
            ctx.moveTo(x3, y3);
            ctx.lineTo(x4, y4);
        }
        ctx.stroke();

        // Ordenar segmentos por altura Z
        if (!geometry._sortedSegments) {
            geometry._sortedSegments = geometry.segments.slice().sort((a, b) => a[2] - b[2]);
        }
        const sorted = geometry._sortedSegments;

        ctx.lineCap = 'round';
        ctx.lineWidth = sorted.length > 8000 ? 1.15 : 1.9;

        for (let i = 0; i < sorted.length; i++) {
            const [x1, y1, z1, x2, y2, z2] = sorted[i];
            const ratio = Math.min(1, Math.max(0, ((z1 + z2) / 2 - minZ) / zSpan));
            const hue = 195 + ratio * 38;
            const light = 48 + ratio * 22;
            ctx.strokeStyle = `hsla(${hue.toFixed(0)}, 90%, ${light.toFixed(0)}%, 0.88)`;

            const [sx1, sy1] = toScreen(x1, y1, z1);
            const [sx2, sy2] = toScreen(x2, y2, z2);
            ctx.beginPath();
            ctx.moveTo(sx1, sy1);
            ctx.lineTo(sx2, sy2);
            ctx.stroke();
        }

        // Etiqueta discreta de dimensiones
        const dims = geometry.dimensions;
        if (dims.x > 0 || dims.y > 0 || dims.z > 0) {
            const label = `${dims.x.toFixed(1)} × ${dims.y.toFixed(1)} × ${dims.z.toFixed(1)} mm`;
            ctx.font = '600 13px "Plus Jakarta Sans", system-ui, -apple-system, sans-serif';
            const tw = ctx.measureText(label).width;
            ctx.fillStyle = 'rgba(15, 23, 42, 0.78)';
            ctx.fillRect(14, height - 34, tw + 18, 24);
            ctx.fillStyle = '#cbd5e1';
            ctx.fillText(label, 23, height - 18);
        }

        return true;
    }

    /**
     * Renderiza una vista previa 3D isométrica en un <canvas> offscreen y devuelve dataURL PNG.
     */
    function renderToolpathPreview(geometry, width = 640, height = 480, viewState = {}) {
        if (!geometry || !geometry.segments || geometry.segments.length === 0) return null;
        if (typeof document === 'undefined') return null;

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        if (!drawToolpathOnCanvas(canvas, geometry, viewState)) return null;

        return {
            dataUrl: canvas.toDataURL('image/png'),
            width,
            height,
            source: 'rendered'
        };
    }

    /**
     * Analiza el contenido de un archivo G-code de cualquier slicer popular.
     */
    function parseGcode(content, originalFileName = '') {
        const info = {
            slicer: 'Desconocido',
            printerModel: '',
            fileName: '',
            printTime: 0,
            filamentWeight: 0,
            weightEstimated: false,
            materialType: '',
            filaments: [],
            pieceCount: 1,
            thumbnail: null,
            dimensions: null
        };

        if (!content || typeof content !== 'string') {
            throw new Error('El contenido del archivo G-code está vacío');
        }

        const lines = content.split(/\r?\n/);
        info.slicer = detectSlicer(lines);
        info.thumbnail = extractEmbeddedThumbnail(lines);

        let timeNormalMode = 0;
        let timeTotalHeader = 0;
        let timeCuraOrStandard = 0;
        let timeGenericEstimated = 0;
        let timeElapsedMax = 0;

        let totalWeightG = 0;
        let perExtruderWeightG = 0;
        let perExtruderWeightList = [];
        let filamentTypesList = [];
        let filamentColorsList = [];
        let totalVolumeCm3 = 0;
        let perExtruderVolumeCm3 = 0;
        let totalLengthMm = 0;
        let perExtruderLengthMm = 0;
        let filamentDiameter = DEFAULT_DIAMETER_MM;
        let explicitDensity = 0;

        let sourceInfoName = '';
        let sourceInfoCount = 0;
        let detectedPrinterModel = '';
        let detectedPrinterSettingsId = '';
        const excludeObjects = new Set();
        const printingObjects = new Set();
        const curaMeshes = new Set();

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const line = rawLine.trim();
            if (!line) continue;

            if (line.startsWith('EXCLUDE_OBJECT_DEFINE')) {
                const nameMatch = line.match(/NAME=([^\s]+)/i);
                if (nameMatch) {
                    const objName = nameMatch[1].replace(/^["']|["']$/g, '');
                    if (!/wipe_?tower|purge_?tower/i.test(objName)) {
                        excludeObjects.add(objName);
                    }
                }
                continue;
            }

            if (!line.startsWith(';')) continue;
            const comment = line.slice(1).trim();
            if (!comment) continue;

            // --- 1. TIEMPO DE IMPRESIÓN ---
            if (/^estimated printing time\s*\(normal mode\)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0) timeNormalMode = secs;
                continue;
            }

            if (/total estimated time\s*[:=]/i.test(comment)) {
                const match = comment.match(/total estimated time\s*[:=]\s*([^;]+)/i);
                if (match) {
                    const secs = parseDurationToSeconds(match[1]);
                    if (secs > 0) timeTotalHeader = secs;
                }
                continue;
            }

            if (/^estimated printing time(?:\s*\([^)]*\))?\s*[:=]/i.test(comment)) {
                if (/silent mode/i.test(comment)) {
                    if (!timeGenericEstimated) {
                        const val = comment.split(/[:=]/).slice(1).join(':');
                        const secs = parseDurationToSeconds(val);
                        if (secs > 0) timeGenericEstimated = secs;
                    }
                } else {
                    const val = comment.split(/[:=]/).slice(1).join(':');
                    const secs = parseDurationToSeconds(val);
                    if (secs > 0) timeNormalMode = secs;
                }
                continue;
            }

            if (/^TIME\s*[:=]\s*\d+/i.test(comment)) {
                const m = comment.match(/^TIME\s*[:=]\s*(\d+(?:\.\d+)?)/i);
                if (m) {
                    const secs = Math.round(parseFloat(m[1]));
                    if (secs > 0) timeCuraOrStandard = secs;
                }
                continue;
            }

            if (/^Build time\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0) timeCuraOrStandard = secs;
                continue;
            }

            if (/^(?:Print[\s_]?Time|print_time|estimated_time)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0 && !timeCuraOrStandard) timeCuraOrStandard = secs;
                continue;
            }

            if (/^TIME_ELAPSED\s*[:=]/i.test(comment)) {
                const m = comment.match(/^TIME_ELAPSED\s*[:=]\s*(\d+(?:\.\d+)?)/i);
                if (m) {
                    const secs = Math.round(parseFloat(m[1]));
                    if (secs > timeElapsedMax) timeElapsedMax = secs;
                }
                continue;
            }

            // --- 2. PESO, VOLUMEN Y LONGITUD DE FILAMENTO ---
            if (/^total filament (?:used|weight)\s*\[g\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0) totalWeightG = g;
                continue;
            }

            if (/^filament (?:used|weight)\s*\[g\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0) perExtruderWeightG = g;
                const nums = val
                    .replace(/[\[\]]/g, '')
                    .split(/[,;]/)
                    .map((s) => parseFloat(s.trim()))
                    .filter((n) => Number.isFinite(n));
                if (nums.length > 0) perExtruderWeightList = nums;
                continue;
            }

            if (/^Plastic weight\s*[:=]/i.test(comment)) {
                const m = comment.match(/(\d+(?:\.\d+)?)\s*g\b/i);
                if (m) {
                    const g = parseFloat(m[1]);
                    if (g > 0) totalWeightG = g;
                }
                continue;
            }

            if (/^(?:Filament[\s_]?weight(?:\s*\(g\))?|MATERIAL\.WEIGHT|filament_weight_g|total_filament_weight)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0 && !totalWeightG) totalWeightG = g;
                continue;
            }

            if (/^total filament (?:used|volume)\s*\[(?:cm3|cm\^3|cc)\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const v = sumNumericList(val);
                if (v > 0) totalVolumeCm3 = v;
                continue;
            }
            if (/^filament (?:used|volume)\s*\[(?:cm3|cm\^3|cc)\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const v = sumNumericList(val);
                if (v > 0) perExtruderVolumeCm3 = v;
                continue;
            }
            if (/^Plastic volume\s*[:=]/i.test(comment)) {
                const m = comment.match(/(\d+(?:\.\d+)?)\s*(?:cc|cm3|cm\^3)\b/i);
                if (m) {
                    const v = parseFloat(m[1]);
                    if (v > 0) totalVolumeCm3 = v;
                }
                continue;
            }

            if (/^total filament (?:used|length)\s*\[mm\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const mm = sumNumericList(val);
                if (mm > 0) totalLengthMm = mm;
                continue;
            }
            if (/^filament (?:used|length)\s*\[mm\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const mm = sumNumericList(val);
                if (mm > 0) perExtruderLengthMm = mm;
                continue;
            }
            if (/^total filament (?:used|length)\s*\[m\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const m = sumNumericList(val);
                if (m > 0) totalLengthMm = m * 1000;
                continue;
            }
            if (/^filament (?:used|length)\s*\[m\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const m = sumNumericList(val);
                if (m > 0) perExtruderLengthMm = m * 1000;
                continue;
            }

            if (/^(?:Filament used|Material#\d+\s+Used)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const parts = val.replace(/[\[\]]/g, '').split(/[,;]/);
                let gSum = 0;
                let mmSum = 0;
                for (const part of parts) {
                    const mG = part.match(/(\d+(?:\.\d+)?)\s*g\b/i);
                    const mMm = part.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
                    const mM = part.match(/(\d+(?:\.\d+)?)\s*m\b/i);
                    const mPlain = part.match(/(\d+(?:\.\d+)?)/);
                    if (mG) {
                        gSum += parseFloat(mG[1]);
                    } else if (mMm) {
                        mmSum += parseFloat(mMm[1]);
                    } else if (mM) {
                        mmSum += parseFloat(mM[1]) * 1000;
                    } else if (mPlain) {
                        mmSum += parseFloat(mPlain[1]) * 1000;
                    }
                }
                if (gSum > 0 && !totalWeightG) totalWeightG = gSum;
                if (mmSum > 0) {
                    if (/^Material#\d+\s+Used/i.test(comment)) {
                        perExtruderLengthMm += mmSum;
                    } else if (!totalLengthMm) {
                        totalLengthMm = mmSum;
                    }
                }
                continue;
            }

            if (/^Filament length\s*[:=]/i.test(comment)) {
                const mMm = comment.match(/(\d+(?:\.\d+)?)\s*mm\b/i);
                const mM = comment.match(/(\d+(?:\.\d+)?)\s*m\b/i);
                if (mMm) {
                    totalLengthMm = parseFloat(mMm[1]);
                } else if (mM) {
                    totalLengthMm = parseFloat(mM[1]) * 1000;
                }
                continue;
            }

            // --- 3. PARÁMETROS DE MATERIAL ---
            if (/^(?:filament_diameter|material_diameter)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const m = val.match(/(\d+(?:\.\d+)?)/);
                if (m) {
                    const d = parseFloat(m[1]);
                    if (d >= 1.0 && d <= 3.5) filamentDiameter = d;
                }
                continue;
            }

            if (/^(?:filament_density|material_density)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const m = val.match(/(\d+(?:\.\d+)?)/);
                if (m) {
                    const rho = parseFloat(m[1]);
                    if (rho >= 0.5 && rho <= 3.0) explicitDensity = rho;
                }
                continue;
            }

            if (/^(?:filament_type|MATERIAL\.TYPE|material_type)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':').trim();
                const list = val
                    .split(/[;,]/)
                    .map((s) => s.replace(/^["']|["']$/g, '').trim())
                    .filter(Boolean);
                if (list.length > 0) {
                    if (filamentTypesList.length === 0) filamentTypesList = list;
                    if (!info.materialType) info.materialType = list[0];
                }
                continue;
            }

            if (/^(?:filament_colour|filament_color|extruder_colour)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':').trim();
                const list = val
                    .split(/[;,]/)
                    .map((s) => s.replace(/^["']|["']$/g, '').trim())
                    .filter((s) => /^#[0-9a-f]{3,8}$/i.test(s));
                if (list.length > 0 && filamentColorsList.length === 0) {
                    filamentColorsList = list;
                }
                continue;
            }

            // --- 3b. MODELO DE IMPRESORA ---
            if (/^(?:printer_model|Printer Type|MACHINE_NAME|machine_name)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const cleaned = cleanPrinterName(val);
                if (cleaned && !detectedPrinterModel) detectedPrinterModel = cleaned;
                continue;
            }

            if (/^printer_settings_id\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const cleaned = cleanPrinterName(val);
                if (cleaned && !detectedPrinterSettingsId) detectedPrinterSettingsId = cleaned;
                continue;
            }

            // --- 4. NOMBRE DEL MODELO Y CANTIDAD DE PIEZAS ---
            if (comment.startsWith('source_info:')) {
                try {
                    const jsonStr = comment.slice('source_info:'.length).trim();
                    const sourceInfo = JSON.parse(jsonStr);
                    if (sourceInfo && Array.isArray(sourceInfo.models) && sourceInfo.models.length > 0) {
                        sourceInfoName = cleanFileName(sourceInfo.models[0].name || '');
                        sourceInfoCount = sourceInfo.models.length;
                    }
                } catch (_) {}
                continue;
            }

            if (/^printing object\s+/i.test(comment)) {
                const obj = comment.replace(/^printing object\s+/i, '').trim();
                if (obj && !/wipe_?tower|purge_?tower/i.test(obj)) {
                    printingObjects.add(obj);
                }
                continue;
            }

            if (/^MESH\s*:/i.test(comment)) {
                const mesh = comment.replace(/^MESH\s*:/i, '').trim();
                if (mesh && mesh.toUpperCase() !== 'NONMESH') {
                    curaMeshes.add(mesh);
                }
                continue;
            }
        }

        info.printTime =
            timeNormalMode ||
            timeTotalHeader ||
            timeCuraOrStandard ||
            timeGenericEstimated ||
            timeElapsedMax ||
            0;

        const directWeight = totalWeightG || perExtruderWeightG;
        if (directWeight > 0) {
            info.filamentWeight = directWeight;
            info.weightEstimated = false;
        } else {
            const density = explicitDensity || getDensityForMaterial(info.materialType);
            const volumeCm3 = totalVolumeCm3 || perExtruderVolumeCm3;
            const lengthMm = totalLengthMm || perExtruderLengthMm;

            if (volumeCm3 > 0) {
                info.filamentWeight = volumeCm3 * density;
                info.weightEstimated = true;
            } else if (lengthMm > 0) {
                const radius = filamentDiameter / 2;
                const calcVolumeCm3 = (lengthMm * Math.PI * radius * radius) / 1000;
                info.filamentWeight = calcVolumeCm3 * density;
                info.weightEstimated = true;
            }
        }

        // Construir desglose multi-filamento / AMS si hay pesos por extrusor
        if (perExtruderWeightList.length > 0) {
            const activeFilaments = [];
            perExtruderWeightList.forEach((w, idx) => {
                if (w > 0.001) {
                    activeFilaments.push({
                        id: String(idx + 1),
                        type: filamentTypesList[idx] || filamentTypesList[0] || info.materialType || 'PLA',
                        color: filamentColorsList[idx] || '',
                        weightG: Math.round(w * 100) / 100
                    });
                }
            });
            if (activeFilaments.length > 0) {
                info.filaments = activeFilaments;
                const uniqueTypes = Array.from(new Set(activeFilaments.map((f) => f.type).filter(Boolean)));
                if (uniqueTypes.length > 0) info.materialType = uniqueTypes.join(', ');
            }
        }

        info.printerModel = detectedPrinterModel || detectedPrinterSettingsId || '';

        if (sourceInfoCount > 0) {
            info.pieceCount = sourceInfoCount;
            info.fileName = sourceInfoName || cleanFileName(originalFileName);
        } else if (excludeObjects.size > 0) {
            info.pieceCount = excludeObjects.size;
            const firstObj = Array.from(excludeObjects)[0];
            info.fileName = cleanFileName(originalFileName) || cleanFileName(firstObj);
        } else if (printingObjects.size > 0) {
            info.pieceCount = printingObjects.size;
            info.fileName = cleanFileName(originalFileName) || cleanFileName(Array.from(printingObjects)[0]);
        } else if (curaMeshes.size > 0) {
            info.pieceCount = curaMeshes.size;
            info.fileName = cleanFileName(originalFileName) || cleanFileName(Array.from(curaMeshes)[0]);
        } else {
            info.pieceCount = 1;
            info.fileName = cleanFileName(originalFileName);
        }

        if (info.printTime === 0 && info.filamentWeight === 0) {
            throw new Error(
                'No se encontró información de tiempo ni de filamento en el archivo G-code'
            );
        }

        return info;
    }

    /**
     * Lector ZIP minimalista sin dependencias externas (soporta método 0 Store y 8 Deflate).
     * Funciona en navegador (DecompressionStream) y en Node.js (zlib).
     */
    function parseZipDirectory(bytes) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const len = bytes.byteLength;
        const minEocd = Math.max(0, len - 65557);
        let eocdOffset = -1;

        for (let i = len - 22; i >= minEocd; i--) {
            if (view.getUint32(i, true) === 0x06054b50) {
                eocdOffset = i;
                break;
            }
        }
        if (eocdOffset < 0) {
            throw new Error('El archivo .3mf no tiene una estructura ZIP válida');
        }

        const totalEntries = view.getUint16(eocdOffset + 10, true);
        let offset = view.getUint32(eocdOffset + 16, true);
        const decoder = new TextDecoder('utf-8');
        const entries = [];

        for (let i = 0; i < totalEntries && offset + 46 <= len; i++) {
            if (view.getUint32(offset, true) !== 0x02014b50) break;
            const compMethod = view.getUint16(offset + 10, true);
            const compSize = view.getUint32(offset + 20, true);
            const uncompSize = view.getUint32(offset + 24, true);
            const nameLen = view.getUint16(offset + 28, true);
            const extraLen = view.getUint16(offset + 30, true);
            const commentLen = view.getUint16(offset + 32, true);
            const localHdrOffset = view.getUint32(offset + 42, true);
            const name = decoder.decode(bytes.subarray(offset + 46, offset + 46 + nameLen));

            entries.push({ name, compMethod, compSize, uncompSize, localHdrOffset });
            offset += 46 + nameLen + extraLen + commentLen;
        }
        return entries;
    }

    function getZipEntryRawSlice(bytes, entry) {
        const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
        const lh = entry.localHdrOffset;
        if (view.getUint32(lh, true) !== 0x04034b50) {
            throw new Error(`Cabecera ZIP inválida para ${entry.name}`);
        }
        const nameLen = view.getUint16(lh + 26, true);
        const extraLen = view.getUint16(lh + 28, true);
        const dataStart = lh + 30 + nameLen + extraLen;
        return bytes.subarray(dataStart, dataStart + entry.compSize);
    }

    async function inflateRawBytes(compressed, maxOutputBytes = 0) {
        if (typeof DecompressionStream !== 'undefined') {
            const ds = new DecompressionStream('deflate-raw');
            const writer = ds.writable.getWriter();
            const writePromise = writer.write(compressed).then(() => writer.close()).catch(() => {});

            const reader = ds.readable.getReader();
            const chunks = [];
            let total = 0;

            try {
                while (true) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    if (value) {
                        chunks.push(value);
                        total += value.byteLength;
                        if (maxOutputBytes > 0 && total >= maxOutputBytes) {
                            await reader.cancel().catch(() => {});
                            break;
                        }
                    }
                }
            } finally {
                await writePromise;
            }

            const outLen = maxOutputBytes > 0 ? Math.min(total, maxOutputBytes) : total;
            const out = new Uint8Array(outLen);
            let pos = 0;
            for (const c of chunks) {
                const take = Math.min(c.byteLength, outLen - pos);
                if (take <= 0) break;
                out.set(c.subarray(0, take), pos);
                pos += take;
            }
            return out;
        }

        // Fallback Node.js para pruebas unitarias
        if (typeof require === 'function') {
            const zlib = require('zlib');
            const inflated = zlib.inflateRawSync(Buffer.from(compressed));
            const arr = new Uint8Array(inflated.buffer, inflated.byteOffset, inflated.byteLength);
            return maxOutputBytes > 0 ? arr.subarray(0, maxOutputBytes) : arr;
        }

        throw new Error('Tu navegador no soporta DecompressionStream para abrir archivos .gcode.3mf');
    }

    async function readZipEntryBytes(bytes, entry, maxOutputBytes = 0) {
        const raw = getZipEntryRawSlice(bytes, entry);
        if (entry.compMethod === 0) {
            return maxOutputBytes > 0 ? raw.subarray(0, maxOutputBytes) : raw;
        }
        if (entry.compMethod === 8) {
            return inflateRawBytes(raw, maxOutputBytes);
        }
        throw new Error(`Método de compresión ZIP no soportado (${entry.compMethod})`);
    }

    async function readZipEntryText(bytes, entry, maxOutputBytes = 0) {
        const data = await readZipEntryBytes(bytes, entry, maxOutputBytes);
        return new TextDecoder('utf-8').decode(data);
    }

    function bytesToBase64(bytes) {
        if (typeof Buffer !== 'undefined') {
            return Buffer.from(bytes).toString('base64');
        }
        let binary = '';
        const chunkSize = 0x8000;
        for (let i = 0; i < bytes.length; i += chunkSize) {
            binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
        }
        return btoa(binary);
    }

    function parseXmlAttributes(tagStr) {
        const attrs = {};
        const regex = /([a-zA-Z0-9_:-]+)\s*=\s*"([^"]*)"/g;
        let m;
        while ((m = regex.exec(tagStr)) !== null) {
            attrs[m[1]] = m[2];
        }
        return attrs;
    }

    /**
     * Analiza archivos .gcode.3mf / .3mf laminados (Bambu Studio, OrcaSlicer, Creality Print, PrusaSlicer).
     */
    async function parseGcode3mf(arrayBuffer, originalFileName = '') {
        const bytes = arrayBuffer instanceof Uint8Array ? arrayBuffer : new Uint8Array(arrayBuffer);
        const entries = parseZipDirectory(bytes);

        const findEntry = (name) =>
            entries.find((e) => e.name.toLowerCase() === name.toLowerCase());

        const info = {
            slicer: 'Desconocido',
            printerModel: '',
            fileName: cleanFileName(originalFileName),
            printTime: 0,
            filamentWeight: 0,
            weightEstimated: false,
            materialType: '',
            filaments: [],
            pieceCount: 1,
            plateCount: 0,
            thumbnail: null,
            dimensions: null
        };

        // 1. Leer miniatura principal del plato (Metadata/plate_1.png, plate_2.png, etc.)
        const plateThumbEntries = entries
            .filter((e) => /^metadata\/plate_\d+\.(png|jpg|jpeg)$/i.test(e.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

        const fallbackThumbEntry =
            plateThumbEntries[0] ||
            entries.find((e) => /^metadata\/thumbnail\.(png|jpg|jpeg)$/i.test(e.name)) ||
            entries.find((e) => /^metadata\/top_\d+\.(png|jpg|jpeg)$/i.test(e.name));

        if (fallbackThumbEntry) {
            try {
                const imgBytes = await readZipEntryBytes(bytes, fallbackThumbEntry);
                const isJpg = /\.(jpg|jpeg)$/i.test(fallbackThumbEntry.name);
                const mime = isJpg ? 'image/jpeg' : 'image/png';
                info.thumbnail = {
                    dataUrl: `data:${mime};base64,${bytesToBase64(imgBytes)}`,
                    width: 512,
                    height: 512,
                    source: 'embedded'
                };
            } catch (_) {}
        }

        // 2a. Leer Metadata/project_settings.config para detectar modelo exacto de impresora
        const projectSettingsEntry = findEntry('Metadata/project_settings.config');
        if (projectSettingsEntry) {
            try {
                const projJson = JSON.parse(await readZipEntryText(bytes, projectSettingsEntry));
                const rawModel = projJson.printer_model || projJson.printer_settings_id || '';
                const cleaned = cleanPrinterName(rawModel);
                if (cleaned) info.printerModel = cleaned;
            } catch (_) {}
        }

        // 2b. Leer Metadata/slice_info.config (Bambu Studio / OrcaSlicer / Creality Print)
        const sliceInfoEntry = findEntry('Metadata/slice_info.config');
        let sliceInfoParsed = false;

        if (sliceInfoEntry) {
            const xml = await readZipEntryText(bytes, sliceInfoEntry);

            if (/X-BBL-Client-Type/i.test(xml)) {
                info.slicer = 'Bambu Studio';
            }

            const plateBlocks = xml.match(/<plate>[\s\S]*?<\/plate>/gi) || [];
            info.plateCount = plateBlocks.length;

            let totalTime = 0;
            let totalWeight = 0;
            let totalObjects = 0;
            const materials = new Set();
            const filamentMap = new Map();

            for (const block of plateBlocks) {
                const metaTags = block.match(/<metadata\s+[^>]*>/gi) || [];
                for (const tag of metaTags) {
                    const attrs = parseXmlAttributes(tag);
                    if (attrs.key === 'prediction') {
                        const secs = Math.round(parseFloat(attrs.value));
                        if (Number.isFinite(secs) && secs > 0) totalTime += secs;
                    } else if (attrs.key === 'weight') {
                        const g = parseFloat(attrs.value);
                        if (Number.isFinite(g) && g > 0) totalWeight += g;
                    } else if (attrs.key === 'printer_model_id' && !info.printerModel && attrs.value) {
                        const mapped = BAMBU_MODEL_IDS[attrs.value.trim()];
                        if (mapped) info.printerModel = mapped;
                    }
                }

                const objectTags = block.match(/<object\s+[^>]*>/gi) || [];
                for (const tag of objectTags) {
                    const attrs = parseXmlAttributes(tag);
                    if (String(attrs.skipped || 'false').toLowerCase() !== 'true') {
                        totalObjects++;
                    }
                }

                const filamentTags = block.match(/<filament\s+[^>]*>/gi) || [];
                let plateFilamentSum = 0;
                for (const tag of filamentTags) {
                    const attrs = parseXmlAttributes(tag);
                    const fType = (attrs.type || 'PLA').trim();
                    const fColor = (attrs.color || '').trim();
                    const fId = (attrs.id || `${fType}-${fColor}`).trim();
                    if (attrs.type) materials.add(fType);
                    const usedG = parseFloat(attrs.used_g);
                    if (Number.isFinite(usedG) && usedG > 0) {
                        plateFilamentSum += usedG;
                        const mapKey = `${fId}|${fType}|${fColor}`;
                        const existing = filamentMap.get(mapKey);
                        if (existing) {
                            existing.weightG = Math.round((existing.weightG + usedG) * 100) / 100;
                        } else {
                            filamentMap.set(mapKey, {
                                id: fId,
                                type: fType,
                                color: fColor,
                                weightG: Math.round(usedG * 100) / 100
                            });
                        }
                    }
                }
                if (totalWeight === 0 && plateFilamentSum > 0) {
                    totalWeight += plateFilamentSum;
                }
            }

            if (totalTime > 0) info.printTime = totalTime;
            if (totalWeight > 0) info.filamentWeight = totalWeight;
            if (totalObjects > 0) info.pieceCount = totalObjects;
            if (materials.size > 0) info.materialType = Array.from(materials).join(', ');
            if (filamentMap.size > 0) info.filaments = Array.from(filamentMap.values());
            sliceInfoParsed = info.printTime > 0 || info.filamentWeight > 0;
        }

        // 3. Leer dimensiones XY desde Metadata/plate_1.json si existe
        let dimX = 0;
        let dimY = 0;
        let dimZ = 0;
        const plateJsonEntry = entries
            .filter((e) => /^metadata\/plate_\d+\.json$/i.test(e.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }))[0];

        if (plateJsonEntry) {
            try {
                const plateJson = JSON.parse(await readZipEntryText(bytes, plateJsonEntry));
                if (Array.isArray(plateJson.bbox_all) && plateJson.bbox_all.length === 4) {
                    dimX = Math.max(0, plateJson.bbox_all[2] - plateJson.bbox_all[0]);
                    dimY = Math.max(0, plateJson.bbox_all[3] - plateJson.bbox_all[1]);
                }
            } catch (_) {}
        }

        // 4. Inspeccionar cabecera de Metadata/plate_*.gcode (para detectar slicer exacto, max_z_height, o parseo completo si faltó slice_info)
        const gcodeEntries = entries
            .filter((e) => /\.gcode$/i.test(e.name))
            .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

        if (gcodeEntries.length > 0) {
            if (sliceInfoParsed) {
                // Solo leer los primeros 64 KB del primer gcode para obtener slicer exacto y max_z_height sin descomprimir 10+ MB
                try {
                    const headerText = await readZipEntryText(bytes, gcodeEntries[0], 64 * 1024);
                    const headerLines = headerText.split(/\r?\n/);
                    const detected = detectSlicer(headerLines);
                    if (detected !== 'Desconocido') info.slicer = detected;

                    for (const line of headerLines) {
                        const mz = line.match(/;\s*max_z_height\s*[:=]\s*(\d+(?:\.\d+)?)/i);
                        if (mz && !dimZ) {
                            dimZ = parseFloat(mz[1]);
                        }
                        if (!info.printerModel) {
                            const pm = line.match(/;\s*(?:printer_model|printer_settings_id)\s*[:=]\s*(.+)/i);
                            if (pm) {
                                const cleaned = cleanPrinterName(pm[1]);
                                if (cleaned) info.printerModel = cleaned;
                            }
                        }
                    }
                } catch (_) {}
            } else {
                // Fallback: no había slice_info.config, parsear los .gcode internos directamente
                let sumTime = 0;
                let sumWeight = 0;
                let sumPieces = 0;

                for (const gEntry of gcodeEntries) {
                    const gText = await readZipEntryText(bytes, gEntry);
                    const parsed = parseGcode(gText, originalFileName);
                    if (info.slicer === 'Desconocido' && parsed.slicer !== 'Desconocido') {
                        info.slicer = parsed.slicer;
                    }
                    if (!info.printerModel && parsed.printerModel) {
                        info.printerModel = parsed.printerModel;
                    }
                    if (!info.materialType && parsed.materialType) {
                        info.materialType = parsed.materialType;
                    }
                    if (!info.thumbnail && parsed.thumbnail) {
                        info.thumbnail = parsed.thumbnail;
                    }
                    sumTime += parsed.printTime;
                    sumWeight += parsed.filamentWeight;
                    sumPieces += parsed.pieceCount;
                    if (parsed.weightEstimated) info.weightEstimated = true;
                }

                info.plateCount = gcodeEntries.length;
                info.printTime = sumTime;
                info.filamentWeight = sumWeight;
                info.pieceCount = Math.max(1, sumPieces);
            }
        }

        if (dimX > 0 || dimY > 0 || dimZ > 0) {
            info.dimensions = { x: dimX, y: dimY, z: dimZ };
        }

        if (info.printTime === 0 && info.filamentWeight === 0) {
            throw new Error(
                'Este archivo .3mf no contiene datos de laminado (G-code / slice_info). Exportalo laminado como .gcode.3mf desde Bambu Studio u OrcaSlicer.'
            );
        }

        return info;
    }

    /**
     * Lee un archivo G-code o .gcode.3mf de forma eficiente y genera miniatura embebida o render 3D fallback.
     */
    async function readGcodeFileSmart(file) {
        const lowerName = String(file.name || '').toLowerCase();
        if (lowerName.endsWith('.3mf')) {
            const buffer = await file.arrayBuffer();
            return parseGcode3mf(buffer, file.name);
        }

        const FULL_READ_LIMIT = 8 * 1024 * 1024; // 8 MB
        const HEAD_BYTES = 1536 * 1024; // 1.5 MB para incluir miniaturas base64 grandes
        const TAIL_BYTES = 512 * 1024; // 512 KB pie

        if (file.size <= FULL_READ_LIMIT) {
            const fullText = await file.text();
            const parsed = parseGcode(fullText, file.name);
            if (!parsed.thumbnail) {
                const geom = extractToolpathGeometry(fullText);
                if (geom) {
                    parsed.geometry = geom;
                    parsed.dimensions = geom.dimensions;
                    parsed.thumbnail = renderToolpathPreview(geom);
                }
            }
            return parsed;
        }

        const headText = await file.slice(0, HEAD_BYTES).text();
        const tailText = await file.slice(Math.max(0, file.size - TAIL_BYTES)).text();
        const combined = headText + '\n' + tailText;

        try {
            const parsed = parseGcode(combined, file.name);
            if (parsed.printTime > 0 && parsed.filamentWeight > 0) {
                if (!parsed.thumbnail && file.size <= 25 * 1024 * 1024) {
                    const fullText = await file.text();
                    const geom = extractToolpathGeometry(fullText);
                    if (geom) {
                        parsed.geometry = geom;
                        parsed.dimensions = geom.dimensions;
                        parsed.thumbnail = renderToolpathPreview(geom);
                    }
                }
                return parsed;
            }
        } catch (_) {}

        const fullText = await file.text();
        const parsed = parseGcode(fullText, file.name);
        if (!parsed.thumbnail) {
            const geom = extractToolpathGeometry(fullText);
            if (geom) {
                parsed.dimensions = geom.dimensions;
                parsed.thumbnail = renderToolpathPreview(geom);
            }
        }
        return parsed;
    }

    const GcodeParser = {
        parseDurationToSeconds,
        parseGcode,
        parseGcode3mf,
        extractEmbeddedThumbnail,
        extractToolpathGeometry,
        drawToolpathOnCanvas,
        renderToolpathPreview,
        readGcodeFileSmart,
        detectSlicer
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = GcodeParser;
    } else {
        global.GcodeParser = GcodeParser;
    }
})(typeof window !== 'undefined' ? window : globalThis);
