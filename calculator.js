(function (global) {
    'use strict';

    const GCODE_EXTENSIONS = ['.gcode', '.gco', '.g', '.3mf'];

    const CURRENCIES = {
        ARS: { code: 'ARS', symbol: 'ARS$', locale: 'es-AR', commercialRound: true },
        USD: { code: 'USD', symbol: 'USD$', locale: 'en-US', commercialRound: false },
        EUR: { code: 'EUR', symbol: 'EUR€', locale: 'es-ES', commercialRound: false },
        MXN: { code: 'MXN', symbol: 'MXN$', locale: 'es-MX', commercialRound: false },
        CLP: { code: 'CLP', symbol: 'CLP$', locale: 'es-CL', commercialRound: true },
        UYU: { code: 'UYU', symbol: 'UYU$', locale: 'es-UY', commercialRound: true }
    };

    const DEFAULT_PRESETS = [
        { id: 'pla', name: 'PLA', cost: 19000, printerWattage: 120, errorMargin: 10 },
        { id: 'petg', name: 'PETG', cost: 22000, printerWattage: 150, errorMargin: 15 },
        { id: 'abs', name: 'ABS', cost: 20000, printerWattage: 180, errorMargin: 20 },
        { id: 'tpu', name: 'TPU', cost: 28000, printerWattage: 120, errorMargin: 15 }
    ];

    function safeStorageGet(key, fallback) {
        if (typeof localStorage === 'undefined') return fallback;
        try {
            const raw = localStorage.getItem(key);
            return raw === null ? fallback : raw;
        } catch (_) {
            return fallback;
        }
    }

    function safeStorageSet(key, value) {
        if (typeof localStorage === 'undefined') return;
        try {
            localStorage.setItem(key, value);
        } catch (_) {}
    }

    function loadSavedCalculations() {
        try {
            const parsed = JSON.parse(safeStorageGet('savedCalculations', '[]'));
            if (!Array.isArray(parsed)) return [];
            return parsed.map((item, idx) => ({
                ...item,
                id: item.id || `legacy-${idx}-${item.date || ''}`
            }));
        } catch (_) {
            return [];
        }
    }

    function loadPresets() {
        try {
            const parsed = JSON.parse(safeStorageGet('materialPresets', 'null'));
            if (Array.isArray(parsed) && parsed.length > 0) {
                return parsed.filter((p) => p && p.name);
            }
        } catch (_) {}
        return DEFAULT_PRESETS.map((p) => ({ ...p }));
    }

    const state = {
        savedCalculations: loadSavedCalculations(),
        presets: loadPresets(),
        activePresetId: null,
        currency: CURRENCIES[safeStorageGet('selectedCurrency', 'ARS')] ? safeStorageGet('selectedCurrency', 'ARS') : 'ARS',
        pauloEnabled: safeStorageGet('pauloEnabled', 'true') !== 'false',
        theme: safeStorageGet('selectedTheme', 'dark') === 'light' ? 'light' : 'dark',
        currentGcode: null,
        lastResult: null,
        draftPresets: [],
        clearConfirmTimer: null
    };

    function escapeHtml(text) {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function getCurrencyConfig(code) {
        return CURRENCIES[code] || CURRENCIES.ARS;
    }

    function formatMoney(amount, currencyCode = state.currency) {
        const cfg = getCurrencyConfig(currencyCode);
        const safe = Number.isFinite(amount) ? amount : 0;
        try {
            const formatted = new Intl.NumberFormat(cfg.locale, {
                minimumFractionDigits: 2,
                maximumFractionDigits: 2
            }).format(safe);
            return `${cfg.symbol} ${formatted}`;
        } catch (_) {
            return `${cfg.symbol} ${safe.toFixed(2)}`;
        }
    }

    function parseNonNegativeNumber(raw, fallback) {
        const trimmed = String(raw ?? '').trim();
        if (trimmed === '') return fallback;
        const parsed = Number(trimmed);
        if (!Number.isFinite(parsed) || parsed < 0) return NaN;
        return parsed;
    }

    function parseTimeInput(value) {
        const match = String(value ?? '').trim().match(/^(\d+):([0-5]?\d):([0-5]?\d)$/);
        if (!match) return null;
        const hours = parseInt(match[1], 10);
        const minutes = parseInt(match[2], 10);
        const seconds = parseInt(match[3], 10);
        return {
            hours,
            minutes,
            seconds,
            totalHours: hours + minutes / 60 + seconds / 3600,
            totalSeconds: hours * 3600 + minutes * 60 + seconds
        };
    }

    function formatSecondsToHMS(totalSeconds) {
        const safeSeconds = Math.max(0, Math.round(totalSeconds || 0));
        const hours = Math.floor(safeSeconds / 3600);
        const minutes = Math.floor((safeSeconds % 3600) / 60);
        const seconds = safeSeconds % 60;
        return `${hours.toString().padStart(2, '0')}:${minutes.toString().padStart(2, '0')}:${seconds.toString().padStart(2, '0')}`;
    }

    function isSupportedGcodeFile(fileName) {
        const lower = String(fileName || '').toLowerCase();
        return GCODE_EXTENSIONS.some((ext) => lower.endsWith(ext));
    }

    /**
     * Núcleo puro de cálculo de costos y precio final (testeable sin DOM).
     */
    function calculateCosts(params) {
        const {
            hoursDecimal,
            materialWeight,
            materialCostPerKg,
            printerWattage,
            electricityRate,
            depreciationPerHour = 0,
            consumablesCost = 0,
            laborCost = 0,
            errorMargin = 0,
            profitMargin = 0,
            useQuantity = false,
            pieceQuantity: rawPieceQuantity = 1,
            includeMercadoLibre = false,
            mlCommission = 0,
            shippingCost = 0,
            currency = 'ARS'
        } = params;

        const pieceQuantity = useQuantity ? Math.max(1, Math.floor(rawPieceQuantity)) : 1;

        if (!Number.isFinite(hoursDecimal) || hoursDecimal < 0) {
            throw new Error('El tiempo de impresión no es válido');
        }
        if (!Number.isFinite(materialWeight) || materialWeight <= 0) {
            throw new Error('El peso del material debe ser mayor a 0');
        }
        if (!Number.isFinite(materialCostPerKg) || materialCostPerKg < 0) {
            throw new Error('El costo del material no puede ser negativo');
        }
        if (!Number.isFinite(printerWattage) || printerWattage < 0) {
            throw new Error('El consumo de la impresora no puede ser negativo');
        }
        if (!Number.isFinite(electricityRate) || electricityRate < 0) {
            throw new Error('El costo de electricidad no puede ser negativo');
        }
        if (!Number.isFinite(depreciationPerHour) || depreciationPerHour < 0) {
            throw new Error('La amortización por hora no puede ser negativa');
        }
        if (!Number.isFinite(consumablesCost) || consumablesCost < 0) {
            throw new Error('El costo de insumos no puede ser negativo');
        }
        if (!Number.isFinite(laborCost) || laborCost < 0) {
            throw new Error('El costo de mano de obra no puede ser negativo');
        }
        if (!Number.isFinite(errorMargin) || errorMargin < 0) {
            throw new Error('El margen de error no puede ser negativo');
        }
        if (!Number.isFinite(profitMargin) || profitMargin < 0) {
            throw new Error('El margen de ganancia no puede ser negativo');
        }
        if (includeMercadoLibre) {
            if (!Number.isFinite(mlCommission) || mlCommission < 0 || mlCommission >= 100) {
                throw new Error('La comisión de MercadoLibre debe ser un porcentaje entre 0 y 99.9%');
            }
            if (!Number.isFinite(shippingCost) || shippingCost < 0) {
                throw new Error('El costo de envío no puede ser negativo');
            }
        }

        // 1. Material
        const totalMaterialCost = (materialWeight / 1000) * materialCostPerKg;
        const materialCostPerPiece = totalMaterialCost / pieceQuantity;

        // 2. Electricidad
        const totalElectricityCost = hoursDecimal * (printerWattage / 1000) * electricityRate;
        const electricityCostPerPiece = totalElectricityCost / pieceQuantity;

        // 3. Amortización / desgaste de impresora
        const totalDepreciationCost = hoursDecimal * depreciationPerHour;
        const depreciationCostPerPiece = totalDepreciationCost / pieceQuantity;

        // 4. Fallas (sobre material + electricidad + amortización de horas de máquina)
        const totalFailureCost =
            (totalMaterialCost + totalElectricityCost + totalDepreciationCost) * (errorMargin / 100);
        const failureCostPerPiece = totalFailureCost / pieceQuantity;

        // 5. Insumos y mano de obra
        const totalConsumablesCost = consumablesCost;
        const consumablesCostPerPiece = totalConsumablesCost / pieceQuantity;

        const totalLaborCost = laborCost;
        const laborCostPerPiece = totalLaborCost / pieceQuantity;

        // 6. Costo total de producción
        const totalCost =
            totalMaterialCost +
            totalElectricityCost +
            totalDepreciationCost +
            totalFailureCost +
            totalConsumablesCost +
            totalLaborCost;
        const costPerPiece = totalCost / pieceQuantity;

        // 7. Precio base con margen de ganancia
        const basePrice = totalCost * (1 + profitMargin / 100);

        // 8. MercadoLibre: envío + gross-up real de comisión
        const appliedShippingCost = includeMercadoLibre ? shippingCost : 0;
        const appliedMlCommission = includeMercadoLibre ? mlCommission : 0;

        let rawTotalToCharge = basePrice;
        if (includeMercadoLibre) {
            const subtotalBeforeML = basePrice + appliedShippingCost;
            rawTotalToCharge = subtotalBeforeML / (1 - appliedMlCommission / 100);
        }

        // 9. Redondeo comercial (múltiplo de 10 - 1 en monedas grandes como ARS/CLP/UYU; 2 decimales en USD/EUR/MXN)
        const currencyCfg = getCurrencyConfig(currency);
        let totalToCharge = 0;
        if (rawTotalToCharge > 0) {
            if (currencyCfg.commercialRound && rawTotalToCharge >= 50) {
                totalToCharge = Math.max(0, Math.ceil(rawTotalToCharge / 10) * 10 - 1);
            } else {
                totalToCharge = Math.round(rawTotalToCharge * 100) / 100;
            }
        }
        const pricePerPiece = totalToCharge / pieceQuantity;

        const mlCommissionAmount = includeMercadoLibre
            ? totalToCharge * (appliedMlCommission / 100)
            : 0;
        const netRevenueAfterML = totalToCharge - mlCommissionAmount - appliedShippingCost;
        const netProfit = netRevenueAfterML - totalCost;

        // Composición visual del precio final (porcentajes que suman 100%)
        const denom = totalToCharge > 0 ? totalToCharge : 1;
        const extrasCost = totalConsumablesCost + totalLaborCost;
        const energyAndWear = totalElectricityCost + totalDepreciationCost;
        const mlAndShipping = mlCommissionAmount + appliedShippingCost;

        const breakdownSegments = [
            { key: 'material', label: 'Material', amount: totalMaterialCost, color: '#3b82f6' },
            { key: 'energy', label: 'Energía/Desgaste', amount: energyAndWear, color: '#f59e0b' },
            { key: 'failure', label: 'Fallas', amount: totalFailureCost, color: '#ef4444' },
            { key: 'extras', label: 'Insumos/M.O.', amount: extrasCost, color: '#8b5cf6' },
            { key: 'ml', label: 'ML y Envío', amount: mlAndShipping, color: '#06b6d4' },
            { key: 'profit', label: 'Ganancia', amount: Math.max(0, netProfit), color: '#10b981' }
        ]
            .filter((seg) => seg.amount > 0.001)
            .map((seg) => ({
                ...seg,
                pct: (seg.amount / denom) * 100
            }));

        return {
            currency: currencyCfg.code,
            pieceQuantity,
            totalMaterialCost,
            materialCostPerPiece,
            totalElectricityCost,
            electricityCostPerPiece,
            totalDepreciationCost,
            depreciationCostPerPiece,
            totalFailureCost,
            failureCostPerPiece,
            totalConsumablesCost,
            consumablesCostPerPiece,
            totalLaborCost,
            laborCostPerPiece,
            totalCost,
            costPerPiece,
            basePrice,
            includeMercadoLibre,
            mlCommission: appliedMlCommission,
            mlCommissionAmount,
            shippingCost: appliedShippingCost,
            totalToCharge,
            pricePerPiece,
            netProfit,
            breakdownSegments
        };
    }

    // --- Lectura del formulario ---
    function readFormInputs() {
        const timeStr = document.getElementById('print-time').value;
        const timeParsed = parseTimeInput(timeStr);

        return {
            budgetName: document.getElementById('budget-name').value.trim(),
            materialCostPerKg: parseNonNegativeNumber(document.getElementById('material-cost').value, NaN),
            materialWeight: parseNonNegativeNumber(document.getElementById('material-weight').value, 0),
            printTimeStr: timeStr.trim(),
            timeParsed,
            printerWattage: parseNonNegativeNumber(document.getElementById('printer-wattage').value, 120),
            electricityRate: parseNonNegativeNumber(document.getElementById('electricity-cost').value, 450),
            depreciationPerHour: parseNonNegativeNumber(document.getElementById('depreciation-cost').value, 0),
            consumablesCost: parseNonNegativeNumber(document.getElementById('consumables-cost').value, 0),
            laborCost: parseNonNegativeNumber(document.getElementById('labor-cost').value, 0),
            errorMargin: parseNonNegativeNumber(document.getElementById('error-margin').value, 0),
            profitMargin: parseNonNegativeNumber(document.getElementById('profit-margin').value, 0),
            useQuantity: document.getElementById('quantity-toggle').checked,
            pieceQuantity: parseInt(document.getElementById('piece-quantity').value, 10),
            includeMercadoLibre: document.getElementById('ml-toggle').checked,
            mlCommission: parseNonNegativeNumber(document.getElementById('ml-commission').value, 13),
            shippingCost: parseNonNegativeNumber(document.getElementById('shipping-cost').value, 0),
            currency: state.currency
        };
    }

    function validateInputs(inputs, showFeedback) {
        if (showFeedback) clearValidationErrors();

        const fail = (id, msg) => {
            if (showFeedback) markInvalid(id, msg);
            return false;
        };

        if (!inputs.timeParsed) {
            return fail('print-time', 'El formato del tiempo debe ser HH:MM:SS (ej: 01:30:00)');
        }
        if (!Number.isFinite(inputs.materialWeight) || inputs.materialWeight <= 0) {
            return fail('material-weight', 'El peso del material debe ser mayor a 0 gramos');
        }
        if (!Number.isFinite(inputs.materialCostPerKg)) {
            return fail('material-cost', 'Ingresa un costo de material válido (mayor o igual a 0)');
        }
        if (!Number.isFinite(inputs.printerWattage)) {
            return fail('printer-wattage', 'El consumo en watts debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.electricityRate)) {
            return fail('electricity-cost', 'El costo de electricidad debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.depreciationPerHour)) {
            return fail('depreciation-cost', 'La amortización por hora debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.consumablesCost)) {
            return fail('consumables-cost', 'El costo de insumos debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.laborCost)) {
            return fail('labor-cost', 'El costo de mano de obra debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.errorMargin)) {
            return fail('error-margin', 'El margen de error debe ser mayor o igual a 0');
        }
        if (!Number.isFinite(inputs.profitMargin)) {
            return fail('profit-margin', 'El margen de ganancia debe ser mayor o igual a 0');
        }
        if (inputs.useQuantity && (!Number.isFinite(inputs.pieceQuantity) || inputs.pieceQuantity < 1)) {
            return fail('piece-quantity', 'La cantidad de piezas debe ser al menos 1');
        }
        if (inputs.includeMercadoLibre) {
            if (!Number.isFinite(inputs.mlCommission) || inputs.mlCommission >= 100) {
                return fail('ml-commission', 'La comisión de MercadoLibre debe estar entre 0% y 99.9%');
            }
            if (!Number.isFinite(inputs.shippingCost)) {
                return fail('shipping-cost', 'El costo de envío debe ser mayor o igual a 0');
            }
        }
        return true;
    }

    function computeFromInputs(inputs) {
        return calculateCosts({
            hoursDecimal: inputs.timeParsed.totalHours,
            materialWeight: inputs.materialWeight,
            materialCostPerKg: inputs.materialCostPerKg,
            printerWattage: inputs.printerWattage,
            electricityRate: inputs.electricityRate,
            depreciationPerHour: inputs.depreciationPerHour,
            consumablesCost: inputs.consumablesCost,
            laborCost: inputs.laborCost,
            errorMargin: inputs.errorMargin,
            profitMargin: inputs.profitMargin,
            useQuantity: inputs.useQuantity,
            pieceQuantity: inputs.useQuantity ? inputs.pieceQuantity : 1,
            includeMercadoLibre: inputs.includeMercadoLibre,
            mlCommission: inputs.mlCommission,
            shippingCost: inputs.shippingCost,
            currency: inputs.currency
        });
    }

    // --- Renderizado de resultados y gráfico visual ---
    function renderResultsPanel(res, inputs) {
        const resultsEl = document.getElementById('results');
        const exportActionsEl = document.getElementById('export-actions');
        const badgeEl = document.getElementById('live-status-badge');
        if (!resultsEl) return;

        if (!res) {
            resultsEl.innerHTML = `
                <div class="results-empty">
                    <i class="fas fa-cube d-block"></i>
                    <p class="mb-1 font-weight-bold">Listo para cotizar</p>
                    <small>Cargá un archivo G-code o ingresá el peso del material para ver el precio y desglose en tiempo real.</small>
                </div>
            `;
            if (exportActionsEl) exportActionsEl.style.display = 'none';
            if (badgeEl) {
                badgeEl.textContent = 'En espera';
                badgeEl.className = 'badge badge-pill badge-secondary';
            }
            state.lastResult = null;
            return;
        }

        state.lastResult = { res, inputs };
        if (exportActionsEl) exportActionsEl.style.display = 'flex';
        if (badgeEl) {
            badgeEl.textContent = 'Actualizado';
            badgeEl.className = 'badge badge-pill badge-success';
        }

        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';
        const fmt = (v) => formatMoney(v, res.currency);

        const barSegmentsHtml = res.breakdownSegments
            .map(
                (seg) =>
                    `<div class="breakdown-seg" style="width: ${seg.pct.toFixed(2)}%; background-color: ${seg.color};" title="${escapeHtml(seg.label)}: ${fmt(seg.amount)} (${seg.pct.toFixed(1)}%)"></div>`
            )
            .join('');

        const legendHtml = res.breakdownSegments
            .map(
                (seg) =>
                    `<span class="legend-item"><span class="legend-dot" style="background-color: ${seg.color};"></span>${escapeHtml(seg.label)} ${seg.pct.toFixed(0)}%</span>`
            )
            .join('');

        const rows = [];
        rows.push(`<tr><td>Material (${inputs.materialWeight} g)</td><td>${fmt(res.totalMaterialCost)}</td></tr>`);
        rows.push(`<tr><td>Electricidad (${escapeHtml(inputs.printTimeStr)})</td><td>${fmt(res.totalElectricityCost)}</td></tr>`);
        if (res.totalDepreciationCost > 0) {
            rows.push(`<tr><td>Amortización / desgaste</td><td>${fmt(res.totalDepreciationCost)}</td></tr>`);
        }
        rows.push(`<tr><td>Fallas (${inputs.errorMargin}%)</td><td>${fmt(res.totalFailureCost)}</td></tr>`);
        if (res.totalConsumablesCost > 0) {
            rows.push(`<tr><td>Insumos</td><td>${fmt(res.totalConsumablesCost)}</td></tr>`);
        }
        if (res.totalLaborCost > 0) {
            rows.push(`<tr><td>Mano de obra / postprocesado</td><td>${fmt(res.totalLaborCost)}</td></tr>`);
        }
        rows.push(`<tr class="row-total"><td>Costo total de producción</td><td>${fmt(res.totalCost)}</td></tr>`);

        if (res.pieceQuantity > 1) {
            rows.push(`<tr><td class="text-muted">Costo por pieza (${res.pieceQuantity} u.)</td><td class="text-muted">${fmt(res.costPerPiece)}</td></tr>`);
        }

        if (res.includeMercadoLibre) {
            rows.push(`<tr><td>Precio base sin ML</td><td>${fmt(res.basePrice)}</td></tr>`);
            if (res.shippingCost > 0) {
                rows.push(`<tr><td>Envío</td><td>${fmt(res.shippingCost)}</td></tr>`);
            }
            rows.push(`<tr><td>Comisión MercadoLibre (${res.mlCommission}%)</td><td>${fmt(res.mlCommissionAmount)}</td></tr>`);
        }

        resultsEl.innerHTML = `
            <div class="price-hero">
                <div class="price-hero-label">Precio final a cobrar (${res.pieceQuantity} ${plural})</div>
                <div class="price-hero-amount">${fmt(res.totalToCharge)}</div>
                <div class="price-hero-sub">
                    <span>Ganancia neta: <strong>${fmt(res.netProfit)}</strong></span>
                    ${res.pieceQuantity > 1 ? `<span>Por pieza: <strong>${fmt(res.pricePerPiece)}</strong></span>` : ''}
                </div>
            </div>

            <div class="breakdown-bar-wrap">
                <div class="breakdown-bar">${barSegmentsHtml}</div>
                <div class="breakdown-legend">${legendHtml}</div>
            </div>

            <table class="breakdown-table">
                <tbody>
                    ${rows.join('')}
                </tbody>
            </table>
        `;
    }

    function updateLivePreview() {
        const inputs = readFormInputs();
        if (!validateInputs(inputs, false)) {
            renderResultsPanel(null, null);
            return;
        }
        try {
            const res = computeFromInputs(inputs);
            renderResultsPanel(res, inputs);
        } catch (_) {
            renderResultsPanel(null, null);
        }
    }

    // --- Acción principal: Calcular y Guardar ---
    function calculate() {
        const inputs = readFormInputs();
        if (!validateInputs(inputs, true)) return;

        const res = computeFromInputs(inputs);
        renderResultsPanel(res, inputs);

        if (state.pauloEnabled) {
            const pauloContainer = document.getElementById('paulo-container');
            if (pauloContainer) {
                pauloContainer.classList.add('show');
                setTimeout(() => pauloContainer.classList.remove('show'), 1000);
            }
        }

        const calculationData = {
            id: `calc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: inputs.budgetName || 'Sin nombre',
            date: new Date().toLocaleDateString(),
            currency: res.currency,
            slicer: state.currentGcode?.slicer || '',
            materialType: state.currentGcode?.materialType || '',
            materialCost: res.totalMaterialCost,
            electricityCost: res.totalElectricityCost,
            depreciationCost: res.totalDepreciationCost,
            failureCost: res.totalFailureCost,
            consumablesCost: res.totalConsumablesCost,
            laborCost: res.totalLaborCost,
            costPerPiece: res.costPerPiece,
            totalCost: res.totalCost,
            totalToCharge: res.totalToCharge,
            netProfit: res.netProfit,
            pieceQuantity: res.pieceQuantity,
            profitMargin: inputs.profitMargin,
            mercadolibre: res.includeMercadoLibre,
            mlCommission: res.mlCommission,
            shippingCost: res.shippingCost,
            inputs: {
                budgetName: inputs.budgetName,
                materialCostPerKg: inputs.materialCostPerKg,
                materialWeight: inputs.materialWeight,
                printTimeStr: inputs.printTimeStr,
                printerWattage: inputs.printerWattage,
                electricityRate: inputs.electricityRate,
                depreciationPerHour: inputs.depreciationPerHour,
                consumablesCost: inputs.consumablesCost,
                laborCost: inputs.laborCost,
                errorMargin: inputs.errorMargin,
                profitMargin: inputs.profitMargin,
                useQuantity: inputs.useQuantity,
                pieceQuantity: inputs.useQuantity ? inputs.pieceQuantity : 1,
                includeMercadoLibre: inputs.includeMercadoLibre,
                mlCommission: inputs.mlCommission,
                shippingCost: inputs.shippingCost,
                currency: inputs.currency
            }
        };

        state.savedCalculations.push(calculationData);
        safeStorageSet('savedCalculations', JSON.stringify(state.savedCalculations));
        displaySavedCalculations();
        showNotification('Presupuesto guardado en el historial', 'success');
    }

    // --- Procesamiento de G-code y vista previa miniatura + popup ---
    async function processGcodeFile(file) {
        if (!global.GcodeParser) {
            throw new Error('No se cargó el módulo GcodeParser');
        }

        const gcodeInfo = await global.GcodeParser.readGcodeFileSmart(file);
        state.currentGcode = {
            ...gcodeInfo,
            originalFileName: file.name
        };

        populateFormFromGcode(gcodeInfo);
        renderGcodeSummary(state.currentGcode);
        updateLivePreview();

        const weightNote = gcodeInfo.weightEstimated ? ' (peso estimado)' : '';
        showNotification(`G-code cargado (${gcodeInfo.slicer})${weightNote}`, 'success');
        return gcodeInfo;
    }

    function renderGcodeSummary(info) {
        const summaryEl = document.getElementById('gcode-summary');
        if (!summaryEl) return;

        const chips = [];
        chips.push(`<span class="meta-chip"><i class="fas fa-layer-group text-primary"></i>${escapeHtml(info.slicer)}</span>`);
        if (info.materialType) {
            chips.push(`<span class="meta-chip"><i class="fas fa-circle text-info"></i>${escapeHtml(info.materialType)}</span>`);
        }
        if (info.printTime > 0) {
            chips.push(`<span class="meta-chip"><i class="far fa-clock text-warning"></i>${escapeHtml(formatSecondsToHMS(info.printTime))}</span>`);
        }
        if (info.filamentWeight > 0) {
            const est = info.weightEstimated ? ' (est.)' : '';
            chips.push(`<span class="meta-chip"><i class="fas fa-weight-hanging text-success"></i>${info.filamentWeight.toFixed(2)} g${est}</span>`);
        }
        if (info.plateCount > 1) {
            chips.push(`<span class="meta-chip"><i class="fas fa-th-large"></i>${info.plateCount} placas</span>`);
        }
        if (info.pieceCount > 1) {
            chips.push(`<span class="meta-chip"><i class="fas fa-cubes"></i>${info.pieceCount} piezas</span>`);
        }
        if (info.dimensions && (info.dimensions.x > 0 || info.dimensions.y > 0)) {
            chips.push(
                `<span class="meta-chip"><i class="fas fa-ruler-combined"></i>${info.dimensions.x.toFixed(0)}×${info.dimensions.y.toFixed(0)}×${info.dimensions.z.toFixed(0)} mm</span>`
            );
        }

        const thumbHtml = info.thumbnail
            ? `
                <button type="button" class="gcode-thumb-btn" id="open-gcode-preview-btn" title="Clic para ampliar vista previa">
                    <img src="${info.thumbnail.dataUrl}" alt="Miniatura de ${escapeHtml(info.fileName || info.originalFileName)}">
                    <span class="gcode-thumb-overlay">
                        <i class="fas fa-search-plus mb-1"></i>
                        Ampliar
                    </span>
                </button>
            `
            : '';

        const sourceNote = info.thumbnail
            ? info.thumbnail.source === 'embedded'
                ? 'Miniatura del slicer · clic para ampliar'
                : 'Vista previa 3D generada · clic para ampliar'
            : 'Sin vista previa disponible';

        summaryEl.innerHTML = `
            <div class="gcode-summary-inner">
                ${thumbHtml}
                <div class="flex-grow-1 min-w-0">
                    <div class="d-flex justify-content-between align-items-start">
                        <div>
                            <div class="font-weight-bold text-break">
                                <i class="fas fa-check-circle text-success mr-1"></i>${escapeHtml(info.originalFileName || info.fileName)}
                            </div>
                            <small class="text-muted">${escapeHtml(sourceNote)}</small>
                        </div>
                    </div>
                    <div class="gcode-meta-chips">${chips.join('')}</div>
                </div>
            </div>
        `;
        summaryEl.style.display = 'block';

        const openBtn = document.getElementById('open-gcode-preview-btn');
        if (openBtn) {
            openBtn.addEventListener('click', () => openGcodePreviewModal(info));
        }
    }

    function openGcodePreviewModal(info) {
        if (!info || !info.thumbnail) return;
        const modal = document.getElementById('gcode-preview-modal');
        const img = document.getElementById('preview-modal-img');
        const title = document.getElementById('preview-modal-title');
        const source = document.getElementById('preview-modal-source');
        const meta = document.getElementById('preview-modal-meta');
        if (!modal || !img) return;

        img.src = info.thumbnail.dataUrl;
        title.textContent = info.fileName || info.originalFileName || 'Vista previa del G-code';
        source.textContent =
            info.thumbnail.source === 'embedded'
                ? `Miniatura embebida por ${info.slicer} (${info.thumbnail.width || '?'}×${info.thumbnail.height || '?'} px)`
                : `Vista previa 3D isométrica generada automáticamente desde trayectorias G-code (${info.slicer})`;

        const chips = [];
        chips.push(`<span class="meta-chip"><strong>Slicer:</strong> ${escapeHtml(info.slicer)}</span>`);
        if (info.materialType) chips.push(`<span class="meta-chip"><strong>Material:</strong> ${escapeHtml(info.materialType)}</span>`);
        if (info.printTime > 0) chips.push(`<span class="meta-chip"><strong>Tiempo:</strong> ${escapeHtml(formatSecondsToHMS(info.printTime))}</span>`);
        if (info.filamentWeight > 0) {
            chips.push(
                `<span class="meta-chip"><strong>Filamento:</strong> ${info.filamentWeight.toFixed(2)} g${info.weightEstimated ? ' (estimado)' : ''}</span>`
            );
        }
        chips.push(`<span class="meta-chip"><strong>Piezas:</strong> ${info.pieceCount}</span>`);
        if (info.dimensions && (info.dimensions.x > 0 || info.dimensions.y > 0)) {
            chips.push(
                `<span class="meta-chip"><strong>Dimensiones:</strong> ${info.dimensions.x.toFixed(1)} × ${info.dimensions.y.toFixed(1)} × ${info.dimensions.z.toFixed(1)} mm</span>`
            );
        }
        meta.innerHTML = chips.join('');

        modal.style.display = 'flex';
        document.body.style.overflow = 'hidden';
    }

    function closeGcodePreviewModal() {
        const modal = document.getElementById('gcode-preview-modal');
        if (modal) modal.style.display = 'none';
        document.body.style.overflow = '';
    }

    function populateFormFromGcode(info) {
        if (info.printTime > 0) {
            document.getElementById('print-time').value = formatSecondsToHMS(info.printTime);
        }
        if (info.filamentWeight > 0) {
            document.getElementById('material-weight').value = info.filamentWeight.toFixed(2);
        }
        if (info.fileName) {
            document.getElementById('budget-name').value = info.fileName;
        }

        const quantityToggle = document.getElementById('quantity-toggle');
        const quantityInputGroup = document.getElementById('quantity-input-group');
        const pieceQuantityInput = document.getElementById('piece-quantity');

        if (quantityToggle && quantityInputGroup && pieceQuantityInput) {
            if (info.pieceCount > 1) {
                quantityToggle.checked = true;
                quantityInputGroup.style.display = 'block';
                pieceQuantityInput.value = info.pieceCount;
            } else {
                quantityToggle.checked = false;
                quantityInputGroup.style.display = 'none';
                pieceQuantityInput.value = 1;
            }
        }
    }

    // --- Presets editables ---
    function renderPresetButtons() {
        const container = document.getElementById('preset-buttons');
        if (!container) return;

        container.innerHTML = state.presets
            .map(
                (p) => `
                <button type="button" class="preset-btn ${state.activePresetId === p.id ? 'active' : ''}" data-preset-id="${escapeHtml(p.id)}">
                    ${escapeHtml(p.name)}
                </button>
            `
            )
            .join('');

        container.querySelectorAll('.preset-btn').forEach((btn) => {
            btn.addEventListener('click', () => loadPreset(btn.dataset.presetId));
        });
    }

    function loadPreset(presetIdOrKey) {
        const key = String(presetIdOrKey || '').toLowerCase();
        const preset = state.presets.find(
            (p) => p.id.toLowerCase() === key || p.name.toLowerCase() === key
        );
        if (!preset) return;

        state.activePresetId = preset.id;
        document.getElementById('material-cost').value = preset.cost;
        document.getElementById('printer-wattage').value = preset.printerWattage;
        document.getElementById('error-margin').value = preset.errorMargin;
        renderPresetButtons();
        updateLivePreview();
        showNotification(`Preset de ${preset.name} cargado`, 'success');
    }

    function openPresetsModal() {
        state.draftPresets = state.presets.map((p) => ({ ...p }));
        renderPresetsEditorRows();
        const modal = document.getElementById('presets-modal');
        if (modal) {
            modal.style.display = 'flex';
            document.body.style.overflow = 'hidden';
        }
    }

    function closePresetsModal() {
        const modal = document.getElementById('presets-modal');
        if (modal) modal.style.display = 'none';
        document.body.style.overflow = '';
    }

    function renderPresetsEditorRows() {
        const listEl = document.getElementById('presets-editor-list');
        if (!listEl) return;

        const header = `
            <div class="preset-editor-row preset-editor-header">
                <span>Material</span>
                <span>Costo/kg</span>
                <span>Watts</span>
                <span>Error %</span>
                <span></span>
            </div>
        `;

        const rows = state.draftPresets
            .map(
                (p, idx) => `
                <div class="preset-editor-row" data-idx="${idx}">
                    <input type="text" class="form-control form-control-sm preset-edit-name" value="${escapeHtml(p.name)}" aria-label="Nombre">
                    <input type="number" class="form-control form-control-sm preset-edit-cost" value="${p.cost}" min="0" step="any" aria-label="Costo por kg">
                    <input type="number" class="form-control form-control-sm preset-edit-watts" value="${p.printerWattage}" min="0" step="any" aria-label="Watts">
                    <input type="number" class="form-control form-control-sm preset-edit-error" value="${p.errorMargin}" min="0" step="any" aria-label="Margen de error">
                    <button type="button" class="btn btn-sm btn-outline-danger preset-delete-btn" data-idx="${idx}" title="Eliminar preset" ${state.draftPresets.length <= 1 ? 'disabled' : ''}>
                        <i class="fas fa-trash"></i>
                    </button>
                </div>
            `
            )
            .join('');

        listEl.innerHTML = header + rows;

        listEl.querySelectorAll('.preset-delete-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                syncDraftPresetsFromDOM();
                const idx = parseInt(btn.dataset.idx, 10);
                if (state.draftPresets.length > 1) {
                    state.draftPresets.splice(idx, 1);
                    renderPresetsEditorRows();
                }
            });
        });
    }

    function syncDraftPresetsFromDOM() {
        const listEl = document.getElementById('presets-editor-list');
        if (!listEl) return;

        const updated = [];
        listEl.querySelectorAll('.preset-editor-row[data-idx]').forEach((row, idx) => {
            const original = state.draftPresets[idx] || { id: `custom-${Date.now()}-${idx}` };
            const name = row.querySelector('.preset-edit-name').value.trim() || original.name;
            const cost = Math.max(0, parseFloat(row.querySelector('.preset-edit-cost').value) || 0);
            const watts = Math.max(0, parseFloat(row.querySelector('.preset-edit-watts').value) || 0);
            const err = Math.max(0, parseFloat(row.querySelector('.preset-edit-error').value) || 0);
            updated.push({
                id: original.id,
                name,
                cost,
                printerWattage: watts,
                errorMargin: err
            });
        });
        state.draftPresets = updated;
    }

    // --- Exportar PDF (Cliente), Copiar y WhatsApp ---
    function buildClientSummaryText() {
        if (!state.lastResult) return '';
        const { res, inputs } = state.lastResult;
        const fmt = (v) => formatMoney(v, res.currency);
        const title = inputs.budgetName || 'Impresión 3D personalizada';
        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';

        const lines = [
            `🖨️ *Presupuesto de Impresión 3D*`,
            `📦 *Trabajo:* ${title}`,
            `🔢 *Cantidad:* ${res.pieceQuantity} ${plural}`
        ];

        if (state.currentGcode?.materialType) {
            lines.push(`🧵 *Material:* ${state.currentGcode.materialType}`);
        }
        if (state.currentGcode?.dimensions && state.currentGcode.dimensions.x > 0) {
            const d = state.currentGcode.dimensions;
            lines.push(`📐 *Dimensiones aprox.:* ${d.x.toFixed(0)} × ${d.y.toFixed(0)} × ${d.z.toFixed(0)} mm`);
        }
        if (res.pieceQuantity > 1) {
            lines.push(`💵 *Precio unitario:* ${fmt(res.pricePerPiece)}`);
        }
        if (res.includeMercadoLibre && res.shippingCost > 0) {
            lines.push(`🚚 *Incluye envío estimado*`);
        }
        lines.push(`✅ *Total a abonar:* ${fmt(res.totalToCharge)}`);
        lines.push(`_Presupuesto válido por 7 días._`);

        return lines.join('\n');
    }

    async function copyClientSummary() {
        const text = buildClientSummaryText();
        if (!text) return;

        try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
            }
            showNotification('Resumen copiado al portapapeles', 'success');
        } catch (_) {
            showNotification('No se pudo copiar al portapapeles', 'danger');
        }
    }

    function shareOnWhatsApp() {
        const text = buildClientSummaryText();
        if (!text) return;
        const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
        window.open(url, '_blank', 'noopener,noreferrer');
    }

    function exportClientPDF() {
        if (!state.lastResult) return;
        if (!global.jspdf || !global.jspdf.jsPDF) {
            showNotification('La librería jsPDF no está disponible', 'danger');
            return;
        }

        const { res, inputs } = state.lastResult;
        const fmt = (v) => formatMoney(v, res.currency);
        const { jsPDF } = global.jspdf;
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });

        const pageW = doc.internal.pageSize.getWidth();
        const margin = 18;
        let y = 20;

        // Banda de encabezado
        doc.setFillColor(15, 23, 42);
        doc.rect(0, 0, pageW, 34, 'F');
        doc.setTextColor(255, 255, 255);
        doc.setFontSize(18);
        doc.setFont(undefined, 'bold');
        doc.text('PRESUPUESTO DE IMPRESION 3D', margin, 17);
        doc.setFontSize(10);
        doc.setFont(undefined, 'normal');
        doc.text(`Fecha: ${new Date().toLocaleDateString()}`, margin, 25);

        y = 46;
        doc.setTextColor(15, 23, 42);

        // Miniatura si hay G-code cargado con imagen
        const hasThumb = Boolean(state.currentGcode && state.currentGcode.thumbnail && state.currentGcode.thumbnail.dataUrl);
        const textColMaxW = hasThumb ? pageW - margin * 2 - 58 : pageW - margin * 2;

        if (hasThumb) {
            try {
                const dataUrl = state.currentGcode.thumbnail.dataUrl;
                const imgFormat = dataUrl.includes('image/jpeg') ? 'JPEG' : 'PNG';
                doc.setDrawColor(203, 213, 225);
                doc.setFillColor(15, 23, 42);
                doc.roundedRect(pageW - margin - 52, y - 4, 52, 52, 3, 3, 'FD');
                doc.addImage(dataUrl, imgFormat, pageW - margin - 50, y - 2, 48, 48, undefined, 'FAST');
            } catch (_) {}
        }

        // Datos del trabajo
        doc.setFontSize(11);
        doc.setTextColor(100, 116, 139);
        doc.text('TRABAJO / PIEZA', margin, y);
        y += 7;

        doc.setFontSize(15);
        doc.setTextColor(15, 23, 42);
        doc.setFont(undefined, 'bold');
        const budgetTitle = inputs.budgetName || 'Impresión 3D personalizada';
        const wrappedTitle = doc.splitTextToSize(budgetTitle, textColMaxW);
        doc.text(wrappedTitle, margin, y);
        y += wrappedTitle.length * 6.5 + 4;

        doc.setFontSize(11);
        doc.setFont(undefined, 'normal');
        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';
        doc.text(`Cantidad: ${res.pieceQuantity} ${plural}`, margin, y);
        y += 6.5;

        if (state.currentGcode?.materialType) {
            doc.text(`Material: ${state.currentGcode.materialType}`, margin, y);
            y += 6.5;
        }
        if (state.currentGcode?.dimensions && state.currentGcode.dimensions.x > 0) {
            const d = state.currentGcode.dimensions;
            doc.text(`Dimensiones aprox.: ${d.x.toFixed(1)} x ${d.y.toFixed(1)} x ${d.z.toFixed(1)} mm`, margin, y);
            y += 6.5;
        }
        if (inputs.printTimeStr && inputs.printTimeStr !== '00:00:00') {
            doc.text(`Tiempo estimado de fabricacion: ${inputs.printTimeStr}`, margin, y);
            y += 6.5;
        }

        y = Math.max(y + 10, hasThumb ? 106 : y + 10);

        // Caja de resumen de precio para cliente (sin exponer margen ni costo interno)
        doc.setFillColor(241, 245, 249);
        doc.setDrawColor(203, 213, 225);
        doc.roundedRect(margin, y, pageW - margin * 2, res.pieceQuantity > 1 ? 42 : 32, 3, 3, 'FD');

        let boxY = y + 11;
        doc.setFontSize(11);
        doc.setTextColor(51, 65, 85);
        if (res.pieceQuantity > 1) {
            doc.text('Precio por unidad:', margin + 8, boxY);
            doc.setFont(undefined, 'bold');
            doc.text(fmt(res.pricePerPiece), pageW - margin - 8, boxY, { align: 'right' });
            doc.setFont(undefined, 'normal');
            boxY += 10;
        }

        if (res.includeMercadoLibre && res.shippingCost > 0) {
            doc.setFontSize(10);
            doc.text('* Incluye costos de envio y publicacion', margin + 8, boxY - 2);
            boxY += 6;
        }

        doc.setFontSize(14);
        doc.setTextColor(5, 150, 105);
        doc.setFont(undefined, 'bold');
        doc.text('TOTAL A ABONAR:', margin + 8, boxY + 3);
        doc.text(fmt(res.totalToCharge), pageW - margin - 8, boxY + 3, { align: 'right' });

        // Pie de página
        doc.setFont(undefined, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(148, 163, 184);
        doc.text('Presupuesto valido por 7 dias. Los tiempos de entrega se confirman al aprobar el pedido.', margin, 280);

        const safeFile = budgetTitle
            .toLowerCase()
            .replace(/[^a-z0-9]+/gi, '_')
            .replace(/^_|_$/g, '') || 'presupuesto';
        doc.save(`presupuesto_${safeFile}.pdf`);
        showNotification('PDF de presupuesto descargado', 'success');
    }

    // --- Historial: buscar, cargar, eliminar, limpiar ---
    function displaySavedCalculations() {
        const calculationsList = document.getElementById('calculations-list');
        const countBadge = document.getElementById('history-count');
        const clearBtn = document.getElementById('btn-clear-history');
        const searchGroup = document.getElementById('history-search-group');
        const searchInput = document.getElementById('history-search');
        if (!calculationsList) return;

        const totalCount = state.savedCalculations.length;
        if (countBadge) countBadge.textContent = String(totalCount);
        if (clearBtn) clearBtn.style.display = totalCount > 0 ? 'inline-block' : 'none';
        if (searchGroup) searchGroup.style.display = totalCount > 0 ? 'flex' : 'none';

        if (totalCount === 0) {
            calculationsList.innerHTML = '<p class="text-muted text-center small mb-0 py-3">Todavía no guardaste presupuestos.</p>';
            return;
        }

        const query = (searchInput ? searchInput.value : '').trim().toLowerCase();
        const filtered = state.savedCalculations
            .slice()
            .reverse()
            .filter((calc) => {
                if (!query) return true;
                const haystack = `${calc.name || ''} ${calc.date || ''} ${calc.materialType || ''} ${calc.slicer || ''}`.toLowerCase();
                return haystack.includes(query);
            });

        if (filtered.length === 0) {
            calculationsList.innerHTML = '<p class="text-muted text-center small mb-0 py-3">No hay resultados para esa búsqueda.</p>';
            return;
        }

        calculationsList.innerHTML = filtered
            .map((calc) => {
                const qty = calc.pieceQuantity || 1;
                const cur = calc.currency || 'ARS';
                const totalCharge = Number(calc.totalToCharge) || 0;
                const totalCost = Number(calc.totalCost) || 0;
                const perPiece = totalCharge / qty;
                const canReload = Boolean(calc.inputs);

                return `
                    <div class="history-item" data-calc-id="${escapeHtml(calc.id)}">
                        <div class="d-flex justify-content-between align-items-start">
                            <div class="history-item-title">${escapeHtml(calc.name || 'Sin nombre')}</div>
                            <small class="text-muted ml-2 text-nowrap">${escapeHtml(calc.date || '')}</small>
                        </div>
                        <div class="d-flex justify-content-between align-items-baseline mt-1">
                            <strong class="text-success">${formatMoney(totalCharge, cur)}</strong>
                            <small class="text-muted">
                                ${qty} ${qty > 1 ? 'piezas' : 'pieza'} · Margen ${escapeHtml(calc.profitMargin ?? 0)}%
                                ${calc.mercadolibre ? ' · <span class="text-info">ML</span>' : ''}
                            </small>
                        </div>
                        <div class="small text-muted mt-1">
                            ${qty > 1 ? `Por pieza: ${formatMoney(perPiece, cur)} · ` : ''}
                            Costo: ${formatMoney(totalCost, cur)}
                        </div>
                        <div class="history-item-actions">
                            ${
                                canReload
                                    ? `<button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 btn-load-calc" data-calc-id="${escapeHtml(calc.id)}"><i class="fas fa-upload mr-1"></i>Cargar</button>`
                                    : ''
                            }
                            <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 btn-delete-calc" data-calc-id="${escapeHtml(calc.id)}"><i class="fas fa-trash-alt mr-1"></i>Eliminar</button>
                        </div>
                    </div>
                `;
            })
            .join('');

        calculationsList.querySelectorAll('.btn-load-calc').forEach((btn) => {
            btn.addEventListener('click', () => loadSavedCalculation(btn.dataset.calcId));
        });

        calculationsList.querySelectorAll('.btn-delete-calc').forEach((btn) => {
            btn.addEventListener('click', () => deleteSavedCalculation(btn.dataset.calcId));
        });
    }

    function loadSavedCalculation(id) {
        const calc = state.savedCalculations.find((c) => c.id === id);
        if (!calc || !calc.inputs) return;

        const inp = calc.inputs;
        if (inp.currency && CURRENCIES[inp.currency]) {
            setCurrency(inp.currency);
        }

        document.getElementById('budget-name').value = inp.budgetName || '';
        document.getElementById('material-cost').value = inp.materialCostPerKg ?? 19000;
        document.getElementById('material-weight').value = inp.materialWeight ?? 0;
        document.getElementById('print-time').value = inp.printTimeStr || '00:00:00';
        document.getElementById('printer-wattage').value = inp.printerWattage ?? 120;
        document.getElementById('electricity-cost').value = inp.electricityRate ?? 450;
        document.getElementById('depreciation-cost').value = inp.depreciationPerHour ?? 0;
        document.getElementById('consumables-cost').value = inp.consumablesCost ?? 0;
        document.getElementById('labor-cost').value = inp.laborCost ?? 0;
        document.getElementById('error-margin').value = inp.errorMargin ?? 10;
        document.getElementById('profit-margin').value = inp.profitMargin ?? 400;

        const qtyToggle = document.getElementById('quantity-toggle');
        const qtyGroup = document.getElementById('quantity-input-group');
        qtyToggle.checked = Boolean(inp.useQuantity);
        qtyGroup.style.display = qtyToggle.checked ? 'block' : 'none';
        document.getElementById('piece-quantity').value = inp.pieceQuantity || 1;

        const mlToggle = document.getElementById('ml-toggle');
        const mlOptions = document.getElementById('ml-options');
        mlToggle.checked = Boolean(inp.includeMercadoLibre);
        mlOptions.style.display = mlToggle.checked ? 'block' : 'none';
        document.getElementById('ml-commission').value = inp.mlCommission ?? 13;
        document.getElementById('shipping-cost').value = inp.shippingCost ?? 0;

        updateLivePreview();
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showNotification(`Presupuesto "${calc.name}" cargado en el formulario`, 'info');
    }

    function deleteSavedCalculation(id) {
        state.savedCalculations = state.savedCalculations.filter((c) => c.id !== id);
        safeStorageSet('savedCalculations', JSON.stringify(state.savedCalculations));
        displaySavedCalculations();
        showNotification('Cálculo eliminado del historial', 'info');
    }

    // --- Moneda, tema, utilidades UI ---
    function setCurrency(code) {
        if (!CURRENCIES[code]) return;
        state.currency = code;
        safeStorageSet('selectedCurrency', code);

        const selector = document.getElementById('currency-selector');
        if (selector) selector.value = code;

        const symbol = CURRENCIES[code].symbol;
        document.querySelectorAll('.currency-label').forEach((el) => {
            el.textContent = symbol;
        });

        updateLivePreview();
    }

    function applyTheme(theme) {
        state.theme = theme === 'light' ? 'light' : 'dark';
        safeStorageSet('selectedTheme', state.theme);

        document.body.classList.toggle('light-mode', state.theme === 'light');
        document.body.classList.toggle('dark-mode', state.theme === 'dark');

        const themeSwitcher = document.getElementById('theme-switcher');
        if (themeSwitcher) themeSwitcher.checked = state.theme === 'light';

        const label = document.querySelector('label[for="theme-switcher"]');
        if (label) {
            label.textContent = state.theme === 'light' ? 'Modo Oscuro' : 'Modo Claro';
        }
    }

    function clearValidationErrors() {
        document.querySelectorAll('#cost-calculator .is-invalid').forEach((el) => {
            el.classList.remove('is-invalid');
        });
    }

    function markInvalid(id, message) {
        const el = document.getElementById(id);
        if (el) {
            el.classList.add('is-invalid');
            el.focus();
        }
        showNotification(message, 'danger');
    }

    function showNotification(message, type = 'info') {
        const notification = document.createElement('div');
        notification.className = `alert alert-${type} alert-dismissible fade show position-fixed toast-notification`;
        notification.style.bottom = '20px';
        notification.style.right = '20px';
        notification.style.zIndex = '9999';
        notification.innerHTML = `
            ${escapeHtml(message)}
            <button type="button" class="close" data-dismiss="alert">
                <span>&times;</span>
            </button>
        `;
        document.body.appendChild(notification);
        setTimeout(() => notification.remove(), 3500);
    }

    // --- Inicialización del DOM ---
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            if (typeof $ !== 'undefined') {
                $(function () {
                    $('[data-toggle="tooltip"]').tooltip();
                });
            }

            // Aplicar tema, moneda, Paulo y presets guardados
            applyTheme(state.theme);
            setCurrency(state.currency);
            renderPresetButtons();
            displaySavedCalculations();
            updateLivePreview();

            // Selector de moneda
            const currencySelector = document.getElementById('currency-selector');
            if (currencySelector) {
                currencySelector.addEventListener('change', (e) => setCurrency(e.target.value));
            }

            // Switch de Paulo
            const pauloToggle = document.getElementById('paulo-toggle');
            if (pauloToggle) {
                pauloToggle.checked = state.pauloEnabled;
                pauloToggle.addEventListener('change', () => {
                    state.pauloEnabled = pauloToggle.checked;
                    safeStorageSet('pauloEnabled', String(state.pauloEnabled));
                });
            }

            // Switch de tema
            const themeSwitcher = document.getElementById('theme-switcher');
            if (themeSwitcher) {
                themeSwitcher.addEventListener('change', () => {
                    applyTheme(themeSwitcher.checked ? 'light' : 'dark');
                });
            }

            // Toggle de cantidad
            const quantityToggle = document.getElementById('quantity-toggle');
            const quantityInputGroup = document.getElementById('quantity-input-group');
            if (quantityToggle && quantityInputGroup) {
                const syncQty = () => {
                    quantityInputGroup.style.display = quantityToggle.checked ? 'block' : 'none';
                    updateLivePreview();
                };
                syncQty();
                quantityToggle.addEventListener('change', syncQty);
            }

            // Toggle de MercadoLibre
            const mlToggle = document.getElementById('ml-toggle');
            const mlOptions = document.getElementById('ml-options');
            if (mlToggle && mlOptions) {
                const syncMl = () => {
                    mlOptions.style.display = mlToggle.checked ? 'block' : 'none';
                    updateLivePreview();
                };
                syncMl();
                mlToggle.addEventListener('change', syncMl);
            }

            // Actualización en tiempo real al escribir en el formulario
            document.querySelectorAll('#cost-calculator input').forEach((input) => {
                input.addEventListener('input', () => {
                    input.classList.remove('is-invalid');
                    updateLivePreview();
                });
            });

            // Botones de exportación
            const btnPdf = document.getElementById('btn-export-pdf');
            if (btnPdf) btnPdf.addEventListener('click', exportClientPDF);

            const btnCopy = document.getElementById('btn-copy-summary');
            if (btnCopy) btnCopy.addEventListener('click', copyClientSummary);

            const btnWa = document.getElementById('btn-share-whatsapp');
            if (btnWa) btnWa.addEventListener('click', shareOnWhatsApp);

            // Búsqueda y limpieza de historial
            const historySearch = document.getElementById('history-search');
            if (historySearch) {
                historySearch.addEventListener('input', displaySavedCalculations);
            }

            const btnClearHistory = document.getElementById('btn-clear-history');
            if (btnClearHistory) {
                btnClearHistory.addEventListener('click', () => {
                    if (btnClearHistory.dataset.confirming === 'true') {
                        clearTimeout(state.clearConfirmTimer);
                        btnClearHistory.dataset.confirming = 'false';
                        btnClearHistory.innerHTML = '<i class="fas fa-trash-alt mr-1"></i>Limpiar';
                        state.savedCalculations = [];
                        safeStorageSet('savedCalculations', '[]');
                        displaySavedCalculations();
                        showNotification('Historial limpiado', 'info');
                    } else {
                        btnClearHistory.dataset.confirming = 'true';
                        btnClearHistory.innerHTML = '<i class="fas fa-exclamation-triangle mr-1"></i>¿Confirmar?';
                        state.clearConfirmTimer = setTimeout(() => {
                            btnClearHistory.dataset.confirming = 'false';
                            btnClearHistory.innerHTML = '<i class="fas fa-trash-alt mr-1"></i>Limpiar';
                        }, 4000);
                    }
                });
            }

            // Modal de vista previa ampliada del G-code
            const previewModal = document.getElementById('gcode-preview-modal');
            const closePreviewBtn = document.getElementById('close-preview-modal');
            if (closePreviewBtn) closePreviewBtn.addEventListener('click', closeGcodePreviewModal);
            if (previewModal) {
                previewModal.addEventListener('click', (e) => {
                    if (e.target === previewModal) closeGcodePreviewModal();
                });
            }

            // Modal de edición de presets
            const editPresetsBtn = document.getElementById('edit-presets-btn');
            const presetsModal = document.getElementById('presets-modal');
            const closePresetsBtn = document.getElementById('close-presets-modal');
            const cancelPresetsBtn = document.getElementById('btn-cancel-presets');
            const savePresetsBtn = document.getElementById('btn-save-presets');
            const resetPresetsBtn = document.getElementById('btn-reset-presets');
            const addPresetBtn = document.getElementById('btn-add-preset');

            if (editPresetsBtn) editPresetsBtn.addEventListener('click', openPresetsModal);
            if (closePresetsBtn) closePresetsBtn.addEventListener('click', closePresetsModal);
            if (cancelPresetsBtn) cancelPresetsBtn.addEventListener('click', closePresetsModal);
            if (presetsModal) {
                presetsModal.addEventListener('click', (e) => {
                    if (e.target === presetsModal) closePresetsModal();
                });
            }

            if (addPresetBtn) {
                addPresetBtn.addEventListener('click', () => {
                    syncDraftPresetsFromDOM();
                    const nameEl = document.getElementById('new-preset-name');
                    const costEl = document.getElementById('new-preset-cost');
                    const wattsEl = document.getElementById('new-preset-watts');
                    const errEl = document.getElementById('new-preset-error');

                    const name = nameEl.value.trim();
                    if (!name) {
                        showNotification('Ingresá un nombre para el nuevo material', 'warning');
                        nameEl.focus();
                        return;
                    }

                    state.draftPresets.push({
                        id: `preset-${Date.now()}`,
                        name,
                        cost: Math.max(0, parseFloat(costEl.value) || 19000),
                        printerWattage: Math.max(0, parseFloat(wattsEl.value) || 120),
                        errorMargin: Math.max(0, parseFloat(errEl.value) || 10)
                    });

                    nameEl.value = '';
                    costEl.value = '';
                    wattsEl.value = '';
                    errEl.value = '';
                    renderPresetsEditorRows();
                });
            }

            if (resetPresetsBtn) {
                resetPresetsBtn.addEventListener('click', () => {
                    state.draftPresets = DEFAULT_PRESETS.map((p) => ({ ...p }));
                    renderPresetsEditorRows();
                });
            }

            if (savePresetsBtn) {
                savePresetsBtn.addEventListener('click', () => {
                    syncDraftPresetsFromDOM();
                    state.presets = state.draftPresets.map((p) => ({ ...p }));
                    safeStorageSet('materialPresets', JSON.stringify(state.presets));
                    renderPresetButtons();
                    closePresetsModal();
                    showNotification('Presets guardados correctamente', 'success');
                });
            }

            // Cerrar modales con tecla Escape
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') {
                    closeGcodePreviewModal();
                    closePresetsModal();
                }
            });

            // Drag and drop / selección de archivos G-code
            const dropZone = document.getElementById('gcode-drop-zone');
            const fileInput = document.getElementById('gcode-input');
            const dropContent = document.getElementById('drop-content');
            const loadingIndicator = document.getElementById('loading-indicator');

            function showLoading() {
                dropContent.style.display = 'none';
                loadingIndicator.style.display = 'block';
            }

            function hideLoading() {
                loadingIndicator.style.display = 'none';
                dropContent.style.display = 'block';
            }

            async function handleSelectedFile(file) {
                if (!file) return;
                if (!isSupportedGcodeFile(file.name)) {
                    showNotification('El archivo debe ser .gcode, .gcode.3mf, .gco o .g', 'danger');
                    return;
                }
                showLoading();
                try {
                    await processGcodeFile(file);
                } catch (error) {
                    console.error('Error procesando archivo:', error);
                    showNotification('Error procesando el archivo: ' + error.message, 'danger');
                } finally {
                    hideLoading();
                    fileInput.value = '';
                }
            }

            if (dropZone && fileInput) {
                ['dragenter', 'dragover', 'dragleave', 'drop'].forEach((eventName) => {
                    document.body.addEventListener(eventName, (e) => {
                        e.preventDefault();
                        e.stopPropagation();
                    }, false);
                });

                dropZone.addEventListener('click', (e) => {
                    if (e.target.closest('label[for="gcode-input"]') || e.target === fileInput) {
                        return;
                    }
                    fileInput.click();
                });

                dropZone.addEventListener('dragenter', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.classList.add('drag-active');
                });

                dropZone.addEventListener('dragover', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.classList.add('drag-active');
                });

                dropZone.addEventListener('dragleave', (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    const rect = dropZone.getBoundingClientRect();
                    if (
                        e.clientX <= rect.left ||
                        e.clientX >= rect.right ||
                        e.clientY <= rect.top ||
                        e.clientY >= rect.bottom
                    ) {
                        dropZone.classList.remove('drag-active');
                    }
                });

                dropZone.addEventListener('drop', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.classList.remove('drag-active');
                    const file = e.dataTransfer.files[0];
                    await handleSelectedFile(file);
                });

                fileInput.addEventListener('change', async (e) => {
                    const file = e.target.files[0];
                    await handleSelectedFile(file);
                });
            }
        });
    }

    const CalculatorCore = {
        calculateCosts,
        parseTimeInput,
        formatSecondsToHMS,
        parseNonNegativeNumber,
        isSupportedGcodeFile,
        formatMoney,
        CURRENCIES,
        DEFAULT_PRESETS
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = CalculatorCore;
    } else {
        global.CalculatorCore = CalculatorCore;
        global.calculate = calculate;
        global.loadPreset = loadPreset;
    }
})(typeof window !== 'undefined' ? window : globalThis);
