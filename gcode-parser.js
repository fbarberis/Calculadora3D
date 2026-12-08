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

    /**
     * Convierte distintos formatos de duración en segundos.
     * Soporta:
     * - "1d 2h 30m 15s", "2h 15m", "45m 12s", "38s"
     * - "1 day 2 hours 30 minutes 15 seconds" (Simplify3D)
     * - "01:30:45" o "105:12:00"
     * - "3661" o "3661.5" (segundos puros, ej. Cura ;TIME:)
     */
    function parseDurationToSeconds(raw) {
        if (raw == null) return 0;
        const text = String(raw).trim();
        if (!text) return 0;

        // Formato HH:MM:SS (permite horas de 1 o más dígitos)
        const hmsMatch = text.match(/^(\d+):(\d{1,2}):(\d{1,2})(?:\.\d+)?$/);
        if (hmsMatch) {
            const h = parseInt(hmsMatch[1], 10);
            const m = parseInt(hmsMatch[2], 10);
            const s = parseInt(hmsMatch[3], 10);
            return h * 3600 + m * 60 + s;
        }

        // Formato numérico puro (segundos)
        if (/^\d+(?:\.\d+)?$/.test(text)) {
            return Math.round(parseFloat(text));
        }

        // Formato con unidades: días, horas, minutos, segundos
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

    /**
     * Suma una lista de valores numéricos separados por coma o punto y coma.
     * Ej: "12.5, 3.2", "[12.5, 3.2]", "12.5m, 3.2m"
     */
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

    /**
     * Detecta el slicer a partir de las líneas de comentario del G-code.
     */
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

    /**
     * Limpia el nombre de archivo para usarlo como nombre de presupuesto por defecto.
     */
    function cleanFileName(fileName) {
        if (!fileName) return '';
        return String(fileName)
            .replace(/\.(gcode|gco|g)$/i, '')
            .replace(/_id_\d+_copy_\d+$/, '')
            .trim();
    }

    /**
     * Extrae densidad promedio o de primer filamento si viene en el G-code.
     */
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
     * Analiza el contenido de un archivo G-code de cualquier slicer popular.
     * @param {string} content Contenido textual (completo o cabecera+pie) del G-code
     * @param {string} [originalFileName] Nombre original del archivo subido
     */
    function parseGcode(content, originalFileName = '') {
        const info = {
            slicer: 'Desconocido',
            fileName: '',
            printTime: 0,
            filamentWeight: 0,
            weightEstimated: false,
            materialType: '',
            pieceCount: 1
        };

        if (!content || typeof content !== 'string') {
            throw new Error('El contenido del archivo G-code está vacío');
        }

        const lines = content.split(/\r?\n/);
        info.slicer = detectSlicer(lines);

        // Candidatos de tiempo con prioridad (menor número = mayor prioridad)
        let timeNormalMode = 0;
        let timeTotalHeader = 0;
        let timeCuraOrStandard = 0;
        let timeGenericEstimated = 0;
        let timeElapsedMax = 0;

        // Candidatos de filamento
        let totalWeightG = 0;
        let perExtruderWeightG = 0;
        let totalVolumeCm3 = 0;
        let perExtruderVolumeCm3 = 0;
        let totalLengthMm = 0;
        let perExtruderLengthMm = 0;
        let filamentDiameter = DEFAULT_DIAMETER_MM;
        let explicitDensity = 0;

        // Piezas y nombre
        let sourceInfoName = '';
        let sourceInfoCount = 0;
        const excludeObjects = new Set();
        const printingObjects = new Set();
        const curaMeshes = new Set();

        for (let i = 0; i < lines.length; i++) {
            const rawLine = lines[i];
            const line = rawLine.trim();
            if (!line) continue;

            // Klipper / Orca / Prusa EXCLUDE_OBJECT_DEFINE (no empieza con ;)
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

            // Solo analizamos comentarios a partir de aquí
            if (!line.startsWith(';')) continue;
            const comment = line.slice(1).trim();
            if (!comment) continue;

            // --- 1. TIEMPO DE IMPRESIÓN ---

            // PrusaSlicer / OrcaSlicer / SuperSlicer / Bambu: normal mode (preferido sobre silent mode)
            if (/^estimated printing time\s*\(normal mode\)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0) timeNormalMode = secs;
                continue;
            }

            // Bambu Studio / OrcaSlicer header: "; model printing time: 1h 2m; total estimated time: 1h 8m"
            if (/total estimated time\s*[:=]/i.test(comment)) {
                const match = comment.match(/total estimated time\s*[:=]\s*([^;]+)/i);
                if (match) {
                    const secs = parseDurationToSeconds(match[1]);
                    if (secs > 0) timeTotalHeader = secs;
                }
                continue;
            }

            // PrusaSlicer / Slic3r / Creality Print sin "(normal mode)" (ignorar silent mode si hay otro)
            if (/^estimated printing time(?:\s*\([^)]*\))?\s*[:=]/i.test(comment)) {
                if (/silent mode/i.test(comment)) {
                    // Solo usar silent mode si no encontramos ningún otro tiempo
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

            // Cura / Creality Slicer: ";TIME:3661"
            if (/^TIME\s*[:=]\s*\d+/i.test(comment)) {
                const m = comment.match(/^TIME\s*[:=]\s*(\d+(?:\.\d+)?)/i);
                if (m) {
                    const secs = Math.round(parseFloat(m[1]));
                    if (secs > 0) timeCuraOrStandard = secs;
                }
                continue;
            }

            // Simplify3D: ";   Build time: 1 hour 23 minutes"
            if (/^Build time\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0) timeCuraOrStandard = secs;
                continue;
            }

            // ideaMaker / FlashPrint / genéricos: ";Print Time: 3661" o ";Print Time: 1h 2m 3s"
            if (/^(?:Print[\s_]?Time|print_time|estimated_time)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const secs = parseDurationToSeconds(val);
                if (secs > 0 && !timeCuraOrStandard) timeCuraOrStandard = secs;
                continue;
            }

            // Fallback: ";TIME_ELAPSED:3661.45" (Cura / Klipper / otros)
            if (/^TIME_ELAPSED\s*[:=]/i.test(comment)) {
                const m = comment.match(/^TIME_ELAPSED\s*[:=]\s*(\d+(?:\.\d+)?)/i);
                if (m) {
                    const secs = Math.round(parseFloat(m[1]));
                    if (secs > timeElapsedMax) timeElapsedMax = secs;
                }
                continue;
            }

            // --- 2. PESO, VOLUMEN Y LONGITUD DE FILAMENTO ---

            // Peso total explícito en gramos (OrcaSlicer / Bambu / PrusaSlicer / Creality Print)
            if (/^total filament (?:used|weight)\s*\[g\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0) totalWeightG = g;
                continue;
            }

            // Peso por extrusor o único en gramos (PrusaSlicer / OrcaSlicer / Bambu / SuperSlicer)
            if (/^filament (?:used|weight)\s*\[g\]\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0) perExtruderWeightG = g;
                continue;
            }

            // Simplify3D: ";   Plastic weight: 45.32 g (0.10 lb)"
            if (/^Plastic weight\s*[:=]/i.test(comment)) {
                const m = comment.match(/(\d+(?:\.\d+)?)\s*g\b/i);
                if (m) {
                    const g = parseFloat(m[1]);
                    if (g > 0) totalWeightG = g;
                }
                continue;
            }

            // Cura (plugins / versiones recientes) / ideaMaker / genéricos:
            // ";Filament weight = 45.32", ";Filament Weight(g): 45.32", ";MATERIAL.WEIGHT:45.32", ";filament_weight_g = 45.32"
            if (/^(?:Filament[\s_]?weight(?:\s*\(g\))?|MATERIAL\.WEIGHT|filament_weight_g|total_filament_weight)\s*[:=]/i.test(comment)) {
                const val = comment.split(/[:=]/).slice(1).join(':');
                const g = sumNumericList(val);
                if (g > 0 && !totalWeightG) totalWeightG = g;
                continue;
            }

            // Volumen en cm³ / cc (PrusaSlicer / Orca / Bambu / Simplify3D)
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

            // Longitud de filamento en mm o m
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

            // Cura: ";Filament used: 12.345m" o ";Filament used: 10.2m, 2.1m"
            // Slic3r clásico: "; filament used = 1234.5mm (2.9cm3)" o "; filament used = 42.5g"
            // ideaMaker: ";Filament Used: 12.345" (metros) o ";Material#1 Used: 12.345"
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
                        // Cura / ideaMaker reportan en metros cuando no hay unidad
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

            // Simplify3D: ";   Filament length: 12345.6 mm (12.35 m)"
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

            // --- 3. PARÁMETROS DE MATERIAL (para convertir longitud/volumen a gramos si falta el peso) ---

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
                const firstType = val.split(/[;,]/)[0].replace(/^["']|["']$/g, '').trim();
                if (firstType && !info.materialType) {
                    info.materialType = firstType;
                }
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
                } catch (_) {
                    // Ignorar JSON malformado en source_info
                }
                continue;
            }

            // PrusaSlicer / OrcaSlicer: "; printing object pieza.stl id:0 copy 0"
            if (/^printing object\s+/i.test(comment)) {
                const obj = comment.replace(/^printing object\s+/i, '').trim();
                if (obj && !/wipe_?tower|purge_?tower/i.test(obj)) {
                    printingObjects.add(obj);
                }
                continue;
            }

            // Cura: ";MESH:pieza.stl" (ignorar NONMESH)
            if (/^MESH\s*:/i.test(comment)) {
                const mesh = comment.replace(/^MESH\s*:/i, '').trim();
                if (mesh && mesh.toUpperCase() !== 'NONMESH') {
                    curaMeshes.add(mesh);
                }
                continue;
            }
        }

        // Resolver tiempo final según prioridad
        info.printTime =
            timeNormalMode ||
            timeTotalHeader ||
            timeCuraOrStandard ||
            timeGenericEstimated ||
            timeElapsedMax ||
            0;

        // Resolver peso final (directo en g, o estimado desde volumen/longitud)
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

        // Resolver cantidad de piezas y nombre del presupuesto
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
     * Lee un archivo File de forma eficiente (incluso G-codes de >100 MB):
     * para archivos grandes lee primero cabecera y pie (512 KB c/u) y solo hace
     * lectura completa si no encontró los metadatos.
     */
    async function readGcodeFileSmart(file) {
        const FULL_READ_LIMIT = 5 * 1024 * 1024; // 5 MB
        const SLICE_BYTES = 512 * 1024; // 512 KB inicio + 512 KB final

        if (file.size <= FULL_READ_LIMIT) {
            const fullText = await file.text();
            return parseGcode(fullText, file.name);
        }

        // Archivo grande: leer inicio y final primero
        const headText = await file.slice(0, SLICE_BYTES).text();
        const tailText = await file.slice(Math.max(0, file.size - SLICE_BYTES)).text();
        const combined = headText + '\n' + tailText;

        try {
            const parsed = parseGcode(combined, file.name);
            // Si encontró tanto tiempo como peso, listo sin congelar la pestaña
            if (parsed.printTime > 0 && parsed.filamentWeight > 0) {
                return parsed;
            }
        } catch (_) {
            // Continuar con lectura completa como fallback
        }

        const fullText = await file.text();
        return parseGcode(fullText, file.name);
    }

    const GcodeParser = {
        parseDurationToSeconds,
        parseGcode,
        readGcodeFileSmart,
        detectSlicer
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = GcodeParser;
    } else {
        global.GcodeParser = GcodeParser;
    }
})(typeof window !== 'undefined' ? window : globalThis);
