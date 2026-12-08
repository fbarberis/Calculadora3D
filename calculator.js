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
        { id: 'pla', name: 'PLA', cost: 19000, printerWattage: 120, errorMargin: 5 },
        { id: 'petg', name: 'PETG', cost: 22000, printerWattage: 150, errorMargin: 10 },
        { id: 'abs', name: 'ABS', cost: 20000, printerWattage: 180, errorMargin: 15 },
        { id: 'tpu', name: 'TPU', cost: 28000, printerWattage: 120, errorMargin: 10 }
    ];

    // Cargar catálogo de impresoras desde printers-catalog.js (browser o Node)
    const _PrintersCatalog =
        global.PrintersCatalog ||
        (typeof require === 'function' ? require('./printers-catalog.js') : { PRINTER_CATALOG_VERSION: 2, DEFAULT_PRINTERS: [] });
    const PRINTER_CATALOG_VERSION = _PrintersCatalog.PRINTER_CATALOG_VERSION || 2;
    const DEFAULT_PRINTERS = _PrintersCatalog.DEFAULT_PRINTERS || [];

    const DEFAULT_BRANDING = {
        name: '',
        contact: '',
        social: '',
        deposit: '',
        validityDays: 7,
        notes: 'Los tiempos de entrega se confirman al aprobar el pedido.',
        accentColor: '#3b82f6',
        logoDataUrl: ''
    };

    const DEFAULT_USER_SETTINGS = {
        printerId: 'default-avg',
        currency: 'ARS',
        materialCost: 19000,
        electricityCost: 450,
        consumablesCost: 0,
        laborCost: 0,
        errorMargin: 5,
        profitMargin: 400,
        discountPercent: 0,
        roundingMode: 'auto', // 'auto' | 'commercial' | 'exact'
        includeMercadoLibre: false,
        mlCommission: 13,
        shippingCost: 0
    };

    const WHOLESALE_TIERS = [
        { qty: 1, discount: 0 },
        { qty: 5, discount: 10 },
        { qty: 10, discount: 15 },
        { qty: 25, discount: 20 }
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

    function loadJsonStorage(key, fallback) {
        try {
            const parsed = JSON.parse(safeStorageGet(key, 'null'));
            return parsed !== null ? parsed : fallback;
        } catch (_) {
            return fallback;
        }
    }

    function loadSavedCalculations() {
        const parsed = loadJsonStorage('savedCalculations', []);
        if (!Array.isArray(parsed)) return [];
        return parsed.map((item, idx) => ({
            ...item,
            id: item.id || `legacy-${idx}-${item.date || ''}`
        }));
    }

    function loadPresets() {
        const parsed = loadJsonStorage('materialPresets', null);
        if (Array.isArray(parsed) && parsed.length > 0) {
            return parsed.filter((p) => p && p.name);
        }
        return DEFAULT_PRESETS.map((p) => ({ ...p }));
    }

    function loadPrinters() {
        const parsed = loadJsonStorage('printerProfiles', null);
        const savedVersion = parseInt(safeStorageGet('printerCatalogVersion', '1'), 10) || 1;
        if (Array.isArray(parsed) && parsed.length > 0) {
            const valid = parsed.filter((p) => p && p.name);
            // Si hay nuevas impresoras en el catálogo oficial, fusionarlas sin pisar las editadas por el usuario
            if (savedVersion < PRINTER_CATALOG_VERSION) {
                const existingIds = new Set(valid.map((p) => p.id));
                const merged = valid.map((p) => {
                    const def = DEFAULT_PRINTERS.find((d) => d.id === p.id);
                    return def ? { brand: def.brand, aliases: def.aliases, ...p } : p;
                });
                for (const def of DEFAULT_PRINTERS) {
                    if (!existingIds.has(def.id)) {
                        merged.push({ ...def });
                    }
                }
                safeStorageSet('printerProfiles', JSON.stringify(merged));
                safeStorageSet('printerCatalogVersion', String(PRINTER_CATALOG_VERSION));
                return merged;
            }
            return valid;
        }
        safeStorageSet('printerCatalogVersion', String(PRINTER_CATALOG_VERSION));
        return DEFAULT_PRINTERS.map((p) => ({ ...p }));
    }

    function loadBranding() {
        const parsed = loadJsonStorage('businessBranding', null);
        return parsed && typeof parsed === 'object'
            ? { ...DEFAULT_BRANDING, ...parsed }
            : { ...DEFAULT_BRANDING };
    }

    function loadCart() {
        const parsed = loadJsonStorage('orderCart', []);
        return Array.isArray(parsed) ? parsed : [];
    }

    function loadUserSettings() {
        const parsed = loadJsonStorage('userDefaultSettings', null);
        return parsed && typeof parsed === 'object'
            ? { ...DEFAULT_USER_SETTINGS, ...parsed }
            : { ...DEFAULT_USER_SETTINGS };
    }

    const initialUserSettings = loadUserSettings();

    const state = {
        savedCalculations: loadSavedCalculations(),
        presets: loadPresets(),
        printers: loadPrinters(),
        userSettings: initialUserSettings,
        selectedPrinterId: safeStorageGet('selectedPrinterId', initialUserSettings.printerId || 'default-avg'),
        branding: loadBranding(),
        cart: loadCart(),
        activePresetId: null,
        currency: CURRENCIES[safeStorageGet('selectedCurrency', initialUserSettings.currency || 'ARS')]
            ? safeStorageGet('selectedCurrency', initialUserSettings.currency || 'ARS')
            : 'ARS',
        theme: safeStorageGet('selectedTheme', 'dark') === 'light' ? 'light' : 'dark',
        currentGcode: null,
        multiFilaments: [],
        lastResult: null,
        targetPriceScope: 'unit', // 'unit' | 'plate' (cuando pieceQuantity > 1)
        fixedTargetPrice: null, // { price: number, scope: 'unit' | 'plate' } | null
        activeRightTab: 'summary',
        preview3d: { yaw: Math.PI / 4, pitch: 0.55, zoom: 1, geometry: null },
        draftPresets: [],
        draftPrinters: [],
        draftBrandLogo: '',
        clearConfirmTimer: null,
        deferredInstallPrompt: null
    };

    function hexToRgb(hex) {
        const clean = String(hex || '').replace('#', '').trim();
        if (!/^[0-9a-f]{6}$/i.test(clean)) return { r: 59, g: 130, b: 246 };
        return {
            r: parseInt(clean.slice(0, 2), 16),
            g: parseInt(clean.slice(2, 4), 16),
            b: parseInt(clean.slice(4, 6), 16)
        };
    }

    function darkenRgb({ r, g, b }, factor = 0.16) {
        const clamp = (n) => Math.max(0, Math.min(255, Math.round(n * (1 - factor))));
        return `rgb(${clamp(r)}, ${clamp(g)}, ${clamp(b)})`;
    }

    function applyBrandAccentColor(hex) {
        if (typeof document === 'undefined') return;
        const validHex = /^#[0-9a-f]{6}$/i.test(String(hex || '')) ? hex : '#3b82f6';
        const rgb = hexToRgb(validHex);
        const root = document.documentElement.style;
        root.setProperty('--accent', validHex);
        root.setProperty('--accent-hover', darkenRgb(rgb, 0.16));
        root.setProperty('--accent-rgb', `${rgb.r}, ${rgb.g}, ${rgb.b}`);
    }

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

    function normalizePrinterText(text) {
        return String(text || '')
            .toLowerCase()
            .replace(/[^a-z0-9]+/g, ' ')
            .replace(/\s+/g, ' ')
            .trim();
    }

    /**
     * Empareja el nombre de impresora detectado en un G-code / .gcode.3mf
     * contra los perfiles guardados (priorizando coincidencias más específicas,
     * ej. "A1 mini" antes que "A1"). Si no coincide, cae al Perfil Promedio.
     */
    function matchPrinterProfile(detectedModel, printers = state.printers) {
        const defaultPrinter =
            printers.find((p) => p.id === 'default-avg') || printers[0] || null;
        const normDetected = normalizePrinterText(detectedModel);
        if (!normDetected) {
            return { printer: defaultPrinter, matched: false };
        }

        const candidates = printers
            .filter((p) => p.id !== 'default-avg')
            .map((p) => {
                const normName = normalizePrinterText(p.name);
                const shortModel = normName
                    .replace(/^(?:bambu lab|anycubic|flashforge|creality|prusa|elegoo|qidi|artillery|sovol|hellbot)\s+/, '')
                    .trim();
                const normAliases = Array.isArray(p.aliases)
                    ? p.aliases.map(normalizePrinterText).filter(Boolean)
                    : [];
                const keys = Array.from(new Set([normName, shortModel, ...normAliases].filter((k) => k.length >= 2)));
                return { printer: p, keys };
            });

        // Aplanar todos los patrones de búsqueda y ordenar del más largo/específico al más corto
        const matchRules = [];
        for (const c of candidates) {
            for (const key of c.keys) {
                matchRules.push({ printer: c.printer, key });
            }
        }
        matchRules.sort((a, b) => b.key.length - a.key.length);

        const paddedDetected = ` ${normDetected} `;

        for (const rule of matchRules) {
            if (normDetected === rule.key || paddedDetected.includes(` ${rule.key} `)) {
                return { printer: rule.printer, matched: true };
            }
        }

        return { printer: defaultPrinter, matched: false };
    }

    function getPrinterDepreciationPerHour(printer) {
        if (!printer) return 0;
        const price = Number(printer.price) || 0;
        const hours = Number(printer.lifespanHours) || 0;
        if (price <= 0 || hours <= 0) return 0;
        return Math.round((price / hours) * 100) / 100;
    }

    function roundFinalPrice(rawAmount, currencyCode, roundingMode = 'auto') {
        if (!Number.isFinite(rawAmount) || rawAmount <= 0) return 0;
        const cfg = getCurrencyConfig(currencyCode);
        if (roundingMode === 'exact') {
            return Math.round(rawAmount * 100) / 100;
        }
        const useCommercial =
            roundingMode === 'commercial' || (roundingMode === 'auto' && cfg.commercialRound && rawAmount >= 50);
        if (useCommercial) {
            return Math.max(0, Math.ceil(rawAmount / 10) * 10 - 1);
        }
        return Math.round(rawAmount * 100) / 100;
    }

    function guessPresetCostForType(typeStr) {
        const upper = String(typeStr || '').toUpperCase();
        const exact = state.presets.find((p) => p.name.toUpperCase() === upper);
        if (exact) return exact.cost;
        const partial = state.presets.find((p) => upper.includes(p.name.toUpperCase()));
        if (partial) return partial.cost;
        return state.presets[0] ? state.presets[0].cost : 19000;
    }

    /**
     * Núcleo puro de cálculo de costos y precio final (soporta multi-filamento, amortización, descuento y ML).
     */
    function calculateCosts(params) {
        const {
            hoursDecimal,
            materialWeight,
            materialCostPerKg,
            useMultiFilament = false,
            filaments = [],
            printerWattage,
            electricityRate,
            depreciationPerHour = 0,
            consumablesCost = 0,
            laborCost = 0,
            errorMargin = 0,
            profitMargin = 0,
            discountPercent = 0,
            useQuantity = false,
            pieceQuantity: rawPieceQuantity = 1,
            includeMercadoLibre = false,
            mlCommission = 0,
            shippingCost = 0,
            currency = 'ARS',
            roundingMode = 'auto'
        } = params;

        const pieceQuantity = useQuantity ? Math.max(1, Math.floor(rawPieceQuantity)) : 1;

        if (!Number.isFinite(hoursDecimal) || hoursDecimal < 0) {
            throw new Error('El tiempo de impresión no es válido');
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
        if (!Number.isFinite(discountPercent) || discountPercent < 0 || discountPercent >= 100) {
            throw new Error('El descuento debe estar entre 0% y 99%');
        }
        if (includeMercadoLibre) {
            if (!Number.isFinite(mlCommission) || mlCommission < 0 || mlCommission >= 100) {
                throw new Error('La comisión de MercadoLibre debe ser un porcentaje entre 0 y 99.9%');
            }
            if (!Number.isFinite(shippingCost) || shippingCost < 0) {
                throw new Error('El costo de envío no puede ser negativo');
            }
        }

        // 1. Material (único o multi-filamento / AMS)
        let effectiveWeight = 0;
        let totalMaterialCost = 0;

        if (useMultiFilament && Array.isArray(filaments) && filaments.length > 0) {
            for (const f of filaments) {
                const w = Number(f.weightG);
                const c = Number(f.costPerKg);
                if (!Number.isFinite(w) || w < 0 || !Number.isFinite(c) || c < 0) {
                    throw new Error('Verifica los pesos y costos de cada filamento');
                }
                effectiveWeight += w;
                totalMaterialCost += (w / 1000) * c;
            }
            if (effectiveWeight <= 0) {
                throw new Error('El peso total de filamentos debe ser mayor a 0 gramos');
            }
        } else {
            if (!Number.isFinite(materialWeight) || materialWeight <= 0) {
                throw new Error('El peso del material debe ser mayor a 0');
            }
            if (!Number.isFinite(materialCostPerKg) || materialCostPerKg < 0) {
                throw new Error('El costo del material no puede ser negativo');
            }
            effectiveWeight = materialWeight;
            totalMaterialCost = (materialWeight / 1000) * materialCostPerKg;
        }

        const materialCostPerPiece = totalMaterialCost / pieceQuantity;

        // 2. Electricidad
        const totalElectricityCost = hoursDecimal * (printerWattage / 1000) * electricityRate;
        const electricityCostPerPiece = totalElectricityCost / pieceQuantity;

        // 3. Amortización / desgaste
        const totalDepreciationCost = hoursDecimal * depreciationPerHour;
        const depreciationCostPerPiece = totalDepreciationCost / pieceQuantity;

        // 4. Fallas (solo sobre material + electricidad; se recupera 1:1 sin margen de ganancia)
        const printBaseCost = totalMaterialCost + totalElectricityCost;
        const totalFailureCost = printBaseCost * (errorMargin / 100);
        const failureCostPerPiece = totalFailureCost / pieceQuantity;

        // 5. Insumos y mano de obra (recuperados 1:1 sin margen de ganancia)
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

        // 7. Ganancia aplicada EXCLUSIVAMENTE sobre material + electricidad;
        // fallas, amortización, insumos, mano de obra y ML no se multiplican por el margen
        const baseProfitAmount = printBaseCost * (profitMargin / 100);
        const priceBeforeDiscount = totalCost + baseProfitAmount;
        const discountAmount = priceBeforeDiscount * (discountPercent / 100);
        const basePrice = priceBeforeDiscount - discountAmount;

        // 8. MercadoLibre: envío + gross-up real de comisión
        const appliedShippingCost = includeMercadoLibre ? shippingCost : 0;
        const appliedMlCommission = includeMercadoLibre ? mlCommission : 0;

        let rawTotalToCharge = basePrice;
        if (includeMercadoLibre) {
            const subtotalBeforeML = basePrice + appliedShippingCost;
            rawTotalToCharge = subtotalBeforeML / (1 - appliedMlCommission / 100);
        }

        const totalToCharge = roundFinalPrice(rawTotalToCharge, currency, roundingMode);
        const pricePerPiece = totalToCharge / pieceQuantity;

        // Precio unitario de referencia sin descuento para tabla mayorista
        const rawNoDiscountTotal = includeMercadoLibre
            ? (priceBeforeDiscount + appliedShippingCost) / (1 - appliedMlCommission / 100)
            : priceBeforeDiscount;
        const unitPriceNoDiscount = roundFinalPrice(rawNoDiscountTotal, currency, roundingMode) / pieceQuantity;

        const mlCommissionAmount = includeMercadoLibre
            ? totalToCharge * (appliedMlCommission / 100)
            : 0;
        const netRevenueAfterML = totalToCharge - mlCommissionAmount - appliedShippingCost;
        const netProfit = netRevenueAfterML - totalCost;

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
            currency: getCurrencyConfig(currency).code,
            effectiveWeight,
            pieceQuantity,
            printBaseCost,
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
            priceBeforeDiscount,
            discountPercent,
            discountAmount,
            basePrice,
            includeMercadoLibre,
            mlCommission: appliedMlCommission,
            mlCommissionAmount,
            shippingCost: appliedShippingCost,
            totalToCharge,
            pricePerPiece,
            unitPriceNoDiscount,
            netProfit,
            breakdownSegments
        };
    }

    /**
     * Simulador inverso de Precio Objetivo: dado un precio de venta deseado
     * (por unidad o por toda la placa), devuelve ganancia neta (total y unitaria)
     * y margen equivalente sobre material + electricidad.
     */
    function simulateTargetPrice({
        targetPrice,
        totalCost,
        printBaseCost,
        pieceQuantity = 1,
        scope = 'plate',
        mlCommission = 13,
        shippingCost = 0
    }) {
        const qty = Math.max(1, Math.floor(pieceQuantity) || 1);
        const isPerUnit = qty > 1 && scope === 'unit';
        const plateTargetPrice = isPerUnit ? targetPrice * qty : targetPrice;
        const unitTargetPrice = plateTargetPrice / qty;

        const marginDenom = printBaseCost > 0 ? printBaseCost : totalCost;
        const directProfit = plateTargetPrice - totalCost;
        const directProfitPerUnit = directProfit / qty;
        const directMarginPct = marginDenom > 0 ? (directProfit / marginDenom) * 100 : 0;

        const mlFee = plateTargetPrice * (mlCommission / 100);
        const mlNetRevenue = plateTargetPrice - mlFee - shippingCost;
        const mlProfit = mlNetRevenue - totalCost;
        const mlProfitPerUnit = mlProfit / qty;
        const mlMarginPct = marginDenom > 0 ? (mlProfit / marginDenom) * 100 : 0;

        return {
            pieceQuantity: qty,
            scope: isPerUnit ? 'unit' : 'plate',
            targetPrice: plateTargetPrice,
            plateTargetPrice,
            unitTargetPrice,
            directProfit,
            directProfitPerUnit,
            directMarginPct,
            mlFee,
            mlProfit,
            mlProfitPerUnit,
            mlMarginPct
        };
    }

    /**
     * Construye un objeto de resultado completo usando un precio objetivo exacto
     * (sin redondeo comercial -1), recalculando comisión ML, ganancia neta,
     * margen equivalente y barra de composición.
     */
    function buildTargetPriceResult(baseRes, targetPrice, scope = 'unit') {
        const qty = baseRes.pieceQuantity || 1;
        const isPerUnit = qty > 1 && scope === 'unit';
        const platePrice = Math.round((isPerUnit ? targetPrice * qty : targetPrice) * 100) / 100;
        const unitPrice = platePrice / qty;

        const mlCommAmount = baseRes.includeMercadoLibre
            ? platePrice * (baseRes.mlCommission / 100)
            : 0;
        const netRevenueAfterML = platePrice - mlCommAmount - baseRes.shippingCost;
        const netProfit = netRevenueAfterML - baseRes.totalCost;
        const marginDenom = baseRes.printBaseCost > 0 ? baseRes.printBaseCost : baseRes.totalCost;
        const equivalentMarginPct = marginDenom > 0 ? (netProfit / marginDenom) * 100 : 0;

        const denom = platePrice > 0 ? platePrice : 1;
        const extrasCost = baseRes.totalConsumablesCost + baseRes.totalLaborCost;
        const energyAndWear = baseRes.totalElectricityCost + baseRes.totalDepreciationCost;
        const mlAndShipping = mlCommAmount + baseRes.shippingCost;

        const breakdownSegments = [
            { key: 'material', label: 'Material', amount: baseRes.totalMaterialCost, color: '#3b82f6' },
            { key: 'energy', label: 'Energía/Desgaste', amount: energyAndWear, color: '#f59e0b' },
            { key: 'failure', label: 'Fallas', amount: baseRes.totalFailureCost, color: '#ef4444' },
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
            ...baseRes,
            isTargetOverride: true,
            targetScope: isPerUnit ? 'unit' : 'plate',
            discountPercent: 0,
            discountAmount: 0,
            basePrice: platePrice - mlCommAmount - baseRes.shippingCost,
            mlCommissionAmount: mlCommAmount,
            totalToCharge: platePrice,
            pricePerPiece: unitPrice,
            unitPriceNoDiscount: unitPrice,
            netProfit,
            equivalentMarginPct,
            breakdownSegments
        };
    }

    function buildGroupedPrinterOptionsHtml(includeDetails = true) {
        const groups = new Map();
        for (const p of state.printers) {
            const brand = p.brand || 'Personalizadas';
            if (!groups.has(brand)) groups.set(brand, []);
            groups.get(brand).push(p);
        }

        let html = '';
        for (const [brand, list] of groups.entries()) {
            const opts = list
                .map((p) => {
                    const label = includeDetails
                        ? `${p.name} (${p.watts}W · ${formatMoney(getPrinterDepreciationPerHour(p))}/h)`
                        : p.name;
                    return `<option value="${escapeHtml(p.id)}">${escapeHtml(label)}</option>`;
                })
                .join('');
            html += `<optgroup label="${escapeHtml(brand)}">${opts}</optgroup>`;
        }
        return html;
    }

    // --- Perfiles de Impresoras ---
    function renderPrinterSelector() {
        const select = document.getElementById('printer-profile');
        if (!select) return;

        if (!state.printers.some((p) => p.id === state.selectedPrinterId)) {
            state.selectedPrinterId = state.printers[0] ? state.printers[0].id : '';
        }

        select.innerHTML = buildGroupedPrinterOptionsHtml(true);

        select.value = state.selectedPrinterId;
        updatePrinterInfoHint();
    }

    function updatePrinterInfoHint() {
        const infoEl = document.getElementById('printer-profile-info');
        if (!infoEl) return;
        const printer = state.printers.find((p) => p.id === state.selectedPrinterId);
        if (!printer) {
            infoEl.textContent = '';
            return;
        }
        const dep = getPrinterDepreciationPerHour(printer);
        const extra = printer.notes ? `${printer.notes} · ` : '';
        infoEl.textContent = `${extra}Amortización: ${formatMoney(printer.price)} / ${printer.lifespanHours} h = ${formatMoney(dep)}/h`;
    }

    function applyPrinterProfile(printerId, silent = false) {
        const printer = state.printers.find((p) => p.id === printerId);
        if (!printer) return;
        state.selectedPrinterId = printer.id;
        safeStorageSet('selectedPrinterId', printer.id);

        const select = document.getElementById('printer-profile');
        if (select) select.value = printer.id;

        document.getElementById('printer-wattage').value = printer.watts;
        document.getElementById('depreciation-cost').value = Math.round(getPrinterDepreciationPerHour(printer));
        updatePrinterInfoHint();
        updateLivePreview();
        if (!silent) {
            showNotification(`Impresora "${printer.name}" seleccionada`, 'info');
        }
    }

    // --- Multi-filamento / AMS UI ---
    function renderMultiFilamentRows() {
        const rowsEl = document.getElementById('multifilament-rows');
        const totalsEl = document.getElementById('multifilament-totals');
        if (!rowsEl) return;

        if (state.multiFilaments.length === 0) {
            const defaultCost = parseFloat(document.getElementById('material-cost')?.value) || 19000;
            const defaultWeight = parseFloat(document.getElementById('material-weight')?.value) || 0;
            state.multiFilaments = [
                { id: '1', type: 'PLA', color: '#3b82f6', weightG: defaultWeight, costPerKg: defaultCost }
            ];
        }

        const header = `
            <div class="multifilament-row preset-editor-header">
                <span></span>
                <span>Material</span>
                <span>Gramos</span>
                <span>Costo / kg</span>
                <span></span>
            </div>
        `;

        const rowsHtml = state.multiFilaments
            .map(
                (f, idx) => `
                <div class="multifilament-row" data-fidx="${idx}">
                    <input type="color" class="filament-color-swatch mf-color" value="${escapeHtml(/^#[0-9a-f]{6}$/i.test(f.color) ? f.color : '#3b82f6')}" title="Color del filamento">
                    <input type="text" class="form-control form-control-sm mf-type" value="${escapeHtml(f.type || 'PLA')}" placeholder="Ej: PLA Silk">
                    <input type="number" class="form-control form-control-sm mf-weight" value="${f.weightG}" min="0" step="any" placeholder="g">
                    <input type="number" class="form-control form-control-sm mf-cost" value="${f.costPerKg}" min="0" step="any" placeholder="/kg">
                    <button type="button" class="btn btn-sm btn-outline-danger mf-del" data-fidx="${idx}" ${state.multiFilaments.length <= 1 ? 'disabled' : ''} title="Quitar filamento">
                        <i class="fas fa-times"></i>
                    </button>
                </div>
            `
            )
            .join('');

        rowsEl.innerHTML = header + rowsHtml;

        rowsEl.querySelectorAll('.multifilament-row[data-fidx]').forEach((row) => {
            const idx = parseInt(row.dataset.fidx, 10);
            const syncRow = () => {
                state.multiFilaments[idx].color = row.querySelector('.mf-color').value;
                state.multiFilaments[idx].type = row.querySelector('.mf-type').value.trim() || 'PLA';
                state.multiFilaments[idx].weightG = Math.max(0, parseFloat(row.querySelector('.mf-weight').value) || 0);
                state.multiFilaments[idx].costPerKg = Math.max(0, parseFloat(row.querySelector('.mf-cost').value) || 0);
                updateMultiFilamentSummary();
                updateLivePreview();
            };
            row.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', syncRow));
        });

        rowsEl.querySelectorAll('.mf-del').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.dataset.fidx, 10);
                if (state.multiFilaments.length > 1) {
                    state.multiFilaments.splice(idx, 1);
                    renderMultiFilamentRows();
                    updateLivePreview();
                }
            });
        });

        updateMultiFilamentSummary();
    }

    function updateMultiFilamentSummary() {
        const totalsEl = document.getElementById('multifilament-totals');
        if (!totalsEl) return;
        const sumG = state.multiFilaments.reduce((acc, f) => acc + (Number(f.weightG) || 0), 0);
        const sumCost = state.multiFilaments.reduce(
            (acc, f) => acc + ((Number(f.weightG) || 0) / 1000) * (Number(f.costPerKg) || 0),
            0
        );
        totalsEl.textContent = `Total: ${sumG.toFixed(2)} g · ${formatMoney(sumCost)}`;
        const singleWeightEl = document.getElementById('material-weight');
        if (singleWeightEl && document.getElementById('multifilament-toggle')?.checked) {
            singleWeightEl.value = sumG.toFixed(2);
        }
    }

    function syncMultiFilamentVisibility() {
        const toggle = document.getElementById('multifilament-toggle');
        const panel = document.getElementById('multifilament-panel');
        const singleRow = document.getElementById('single-filament-row');
        if (!toggle || !panel || !singleRow) return;

        const isMulti = toggle.checked;
        panel.style.display = isMulti ? 'block' : 'none';
        singleRow.style.display = isMulti ? 'none' : 'flex';
        if (isMulti) {
            renderMultiFilamentRows();
        }
        updateLivePreview();
    }

    // --- Lectura del formulario ---
    function readFormInputs() {
        const timeStr = document.getElementById('print-time').value;
        const timeParsed = parseTimeInput(timeStr);
        const useMultiFilament = Boolean(document.getElementById('multifilament-toggle')?.checked);

        return {
            budgetName: document.getElementById('budget-name').value.trim(),
            printerId: state.selectedPrinterId,
            useMultiFilament,
            filaments: useMultiFilament ? state.multiFilaments.map((f) => ({ ...f })) : [],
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
            discountPercent: parseNonNegativeNumber(document.getElementById('discount-percent').value, 0),
            useQuantity: document.getElementById('quantity-toggle').checked,
            pieceQuantity: parseInt(document.getElementById('piece-quantity').value, 10),
            includeMercadoLibre: document.getElementById('ml-toggle').checked,
            mlCommission: parseNonNegativeNumber(document.getElementById('ml-commission').value, 13),
            shippingCost: parseNonNegativeNumber(document.getElementById('shipping-cost').value, 0),
            currency: state.currency,
            roundingMode: state.userSettings.roundingMode || 'auto'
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
        if (inputs.useMultiFilament) {
            const totalG = inputs.filaments.reduce((acc, f) => acc + (Number(f.weightG) || 0), 0);
            if (totalG <= 0) {
                if (showFeedback) showNotification('El peso total de los filamentos debe ser mayor a 0 g', 'danger');
                return false;
            }
        } else {
            if (!Number.isFinite(inputs.materialWeight) || inputs.materialWeight <= 0) {
                return fail('material-weight', 'El peso del material debe ser mayor a 0 gramos');
            }
            if (!Number.isFinite(inputs.materialCostPerKg)) {
                return fail('material-cost', 'Ingresa un costo de material válido (mayor o igual a 0)');
            }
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
        if (!Number.isFinite(inputs.discountPercent) || inputs.discountPercent >= 100) {
            return fail('discount-percent', 'El descuento debe estar entre 0% y 99%');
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
        const res = calculateCosts({
            hoursDecimal: inputs.timeParsed.totalHours,
            materialWeight: inputs.materialWeight,
            materialCostPerKg: inputs.materialCostPerKg,
            useMultiFilament: inputs.useMultiFilament,
            filaments: inputs.filaments,
            printerWattage: inputs.printerWattage,
            electricityRate: inputs.electricityRate,
            depreciationPerHour: inputs.depreciationPerHour,
            consumablesCost: inputs.consumablesCost,
            laborCost: inputs.laborCost,
            errorMargin: inputs.errorMargin,
            profitMargin: inputs.profitMargin,
            discountPercent: inputs.discountPercent,
            useQuantity: inputs.useQuantity,
            pieceQuantity: inputs.useQuantity ? inputs.pieceQuantity : 1,
            includeMercadoLibre: inputs.includeMercadoLibre,
            mlCommission: inputs.mlCommission,
            shippingCost: inputs.shippingCost,
            currency: inputs.currency,
            roundingMode: inputs.roundingMode || 'auto'
        });

        if (state.fixedTargetPrice && state.fixedTargetPrice.price > 0) {
            return buildTargetPriceResult(res, state.fixedTargetPrice.price, state.fixedTargetPrice.scope);
        }
        return res;
    }

    // --- Renderizado de resultados, escala mayorista y simulador inverso ---
    function renderResultsPanel(res, inputs) {
        const resultsEl = document.getElementById('results');
        const exportActionsEl = document.getElementById('export-actions');
        const wholesaleSection = document.getElementById('wholesale-section');
        const targetSection = document.getElementById('target-price-section');
        const badgeEl = document.getElementById('live-status-badge');
        if (!resultsEl) return;

        if (!res) {
            resultsEl.innerHTML = `
                <div class="results-empty">
                    <i class="fas fa-cube d-block"></i>
                    <p class="mb-1 font-weight-bold">Listo para cotizar</p>
                    <small>Cargá un archivo G-code / .gcode.3mf o ingresá el peso del material para ver el precio y desglose en tiempo real.</small>
                </div>
            `;
            if (exportActionsEl) exportActionsEl.style.display = 'none';
            if (wholesaleSection) wholesaleSection.style.display = 'none';
            if (targetSection) targetSection.style.display = 'none';
            if (badgeEl) {
                badgeEl.textContent = 'En espera';
                badgeEl.className = 'badge badge-pill badge-secondary';
            }
            state.lastResult = null;
            return;
        }

        state.lastResult = { res, inputs };
        if (exportActionsEl) exportActionsEl.style.display = 'flex';
        if (wholesaleSection) wholesaleSection.style.display = 'block';
        if (targetSection) targetSection.style.display = 'block';
        if (badgeEl) {
            badgeEl.textContent = 'Actualizado';
            badgeEl.className = 'badge badge-pill badge-success';
        }

        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';
        const fmt = (v) => formatMoney(v, res.currency);

        const barSegmentsHtml = res.breakdownSegments
            .map(
                (seg) =>
                    `<div class="breakdown-seg" style="width: ${seg.pct.toFixed(2)}%; background-color: ${seg.color};" data-tooltip="${escapeHtml(seg.label)}: ${fmt(seg.amount)} (${seg.pct.toFixed(1)}%)"></div>`
            )
            .join('');

        const legendHtml = res.breakdownSegments
            .map(
                (seg) =>
                    `<span class="legend-item"><span class="legend-dot" style="background-color: ${seg.color};"></span>${escapeHtml(seg.label)} ${seg.pct.toFixed(0)}%</span>`
            )
            .join('');

        const matLabel = inputs.useMultiFilament
            ? `Materiales (${inputs.filaments.length} filamentos · ${res.effectiveWeight.toFixed(2)} g)`
            : `Material (${res.effectiveWeight} g)`;

        const rows = [];
        rows.push(`<tr><td>${matLabel}</td><td>${fmt(res.totalMaterialCost)}</td></tr>`);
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
        if (res.discountPercent > 0) {
            rows.push(`<tr class="text-warning"><td>Descuento aplicado (${res.discountPercent}%)</td><td>-${fmt(res.discountAmount)}</td></tr>`);
        }
        if (res.includeMercadoLibre) {
            rows.push(`<tr><td>Precio base sin ML</td><td>${fmt(res.basePrice)}</td></tr>`);
            if (res.shippingCost > 0) {
                rows.push(`<tr><td>Envío</td><td>${fmt(res.shippingCost)}</td></tr>`);
            }
            rows.push(`<tr><td>Comisión MercadoLibre (${res.mlCommission}%)</td><td>${fmt(res.mlCommissionAmount)}</td></tr>`);
        }

        const directComparePrice = roundFinalPrice(res.basePrice, res.currency, inputs.roundingMode || 'auto');
        const mlCompareComm = Number.isFinite(inputs.mlCommission) && inputs.mlCommission < 100 ? inputs.mlCommission : 13;
        const mlCompareShip = Number.isFinite(inputs.shippingCost) ? inputs.shippingCost : 0;
        const mlComparePrice = roundFinalPrice(
            (res.basePrice + mlCompareShip) / (1 - mlCompareComm / 100),
            res.currency,
            inputs.roundingMode || 'auto'
        );

        const targetBannerHtml = res.isTargetOverride
            ? `
                <div class="target-override-banner">
                    <span><i class="fas fa-bullseye mr-1 text-primary"></i>Precio objetivo exacto activo (margen eq. ${res.equivalentMarginPct.toFixed(1)}%)</span>
                    <button type="button" class="btn btn-xs btn-outline-secondary" id="btn-clear-fixed-target">Quitar</button>
                </div>
            `
            : '';

        resultsEl.innerHTML = `
            ${targetBannerHtml}
            <div class="price-hero">
                <div class="price-hero-label">Precio final a cobrar (${res.pieceQuantity} ${plural})</div>
                <div class="price-hero-amount">${fmt(res.totalToCharge)}</div>
                <div class="hero-kpi-strip">
                    <div class="hero-kpi-item">
                        <span class="hero-kpi-label">Costo total</span>
                        <span class="hero-kpi-val">${fmt(res.totalCost)}</span>
                    </div>
                    <div class="hero-kpi-item">
                        <span class="hero-kpi-label">Ganancia neta</span>
                        <span class="hero-kpi-val ${res.netProfit >= 0 ? 'text-success' : 'text-danger'}">${fmt(res.netProfit)}</span>
                    </div>
                    ${
                        res.pieceQuantity > 1
                            ? `<div class="hero-kpi-item">
                                   <span class="hero-kpi-label">Por pieza</span>
                                   <span class="hero-kpi-val">${fmt(res.pricePerPiece)}</span>
                               </div>`
                            : `<div class="hero-kpi-item">
                                   <span class="hero-kpi-label">${res.isTargetOverride ? 'Margen real' : 'Margen base'}</span>
                                   <span class="hero-kpi-val">${res.isTargetOverride ? res.equivalentMarginPct.toFixed(1) : inputs.profitMargin}%</span>
                               </div>`
                    }
                </div>
            </div>

            <div class="quick-compare-strip">
                <div class="compare-pill ${!res.includeMercadoLibre ? 'is-active' : ''}" id="quick-compare-direct" style="cursor:pointer;" data-tooltip="Hacé clic para cotizar en modo Venta Directa (sin comisiones de ML).">
                    <span class="compare-pill-label"><i class="fas fa-handshake mr-1"></i>Venta Directa</span>
                    <span class="compare-pill-price">${fmt(directComparePrice)}</span>
                </div>
                <div class="compare-pill ${res.includeMercadoLibre ? 'is-active' : ''}" id="quick-compare-ml" style="cursor:pointer;" data-tooltip="Hacé clic para activar/ver el precio publicado en MercadoLibre (${mlCompareComm}% comisión).">
                    <span class="compare-pill-label"><i class="fas fa-shopping-bag mr-1"></i>MercadoLibre (${mlCompareComm}%)</span>
                    <span class="compare-pill-price">${fmt(mlComparePrice)}</span>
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

        document.getElementById('btn-clear-fixed-target')?.addEventListener('click', () => {
            state.fixedTargetPrice = null;
            updateLivePreview();
            showNotification('Volviste al cálculo normal por porcentaje de ganancia', 'info');
        });

        document.getElementById('quick-compare-direct')?.addEventListener('click', () => {
            const mlToggle = document.getElementById('ml-toggle');
            if (mlToggle && mlToggle.checked) {
                mlToggle.checked = false;
                mlToggle.dispatchEvent(new Event('change'));
            }
        });
        document.getElementById('quick-compare-ml')?.addEventListener('click', () => {
            const mlToggle = document.getElementById('ml-toggle');
            if (mlToggle && !mlToggle.checked) {
                mlToggle.checked = true;
                mlToggle.dispatchEvent(new Event('change'));
            }
        });

        renderWholesaleTiers(res);
        updateTargetPriceSimulator();
    }

    function renderWholesaleTiers(res) {
        const wrap = document.getElementById('wholesale-table-wrap');
        if (!wrap) return;
        const fmt = (v) => formatMoney(v, res.currency);
        const baseUnit = res.unitPriceNoDiscount;

        const rowsHtml = WHOLESALE_TIERS.map((tier) => {
            const unit = roundFinalPrice(
                baseUnit * (1 - tier.discount / 100),
                res.currency,
                state.userSettings.roundingMode || 'auto'
            );
            const total = unit * tier.qty;
            return `
                <tr class="wholesale-tier-row" data-discount="${tier.discount}" data-tooltip="Hacé clic para aplicar ${tier.discount}% de descuento al cálculo actual.">
                    <td><strong>${tier.qty} u.</strong></td>
                    <td>${tier.discount > 0 ? `<span class="badge badge-info">-${tier.discount}%</span>` : '<span class="text-muted">Lista</span>'}</td>
                    <td class="text-right">${fmt(unit)}</td>
                    <td class="text-right font-weight-bold">${fmt(total)}</td>
                </tr>
            `;
        }).join('');

        wrap.innerHTML = `
            <table class="wholesale-table">
                <thead>
                    <tr>
                        <th>Cant.</th>
                        <th>Desc.</th>
                        <th class="text-right">Unitario</th>
                        <th class="text-right">Total</th>
                    </tr>
                </thead>
                <tbody>${rowsHtml}</tbody>
            </table>
        `;

        wrap.querySelectorAll('.wholesale-tier-row').forEach((tr) => {
            tr.addEventListener('click', () => {
                const disc = parseFloat(tr.dataset.discount) || 0;
                const discInput = document.getElementById('discount-percent');
                if (discInput) {
                    discInput.value = disc;
                    updateLivePreview();
                    showNotification(
                        disc > 0 ? `Descuento mayorista del ${disc}% aplicado` : 'Precio de lista (0% descuento) aplicado',
                        'info'
                    );
                }
            });
        });
    }

    function syncTargetScopeButtons(pieceQuantity) {
        const toggleWrap = document.getElementById('target-scope-toggle');
        const unitBtn = document.getElementById('btn-scope-unit');
        const plateBtn = document.getElementById('btn-scope-plate');
        const inputEl = document.getElementById('target-price-input');
        if (!toggleWrap || !unitBtn || !plateBtn || !inputEl) return;

        if (pieceQuantity > 1) {
            toggleWrap.style.display = 'inline-flex';
            plateBtn.textContent = `Placa (${pieceQuantity} u.)`;
            const isUnit = state.targetPriceScope === 'unit';
            unitBtn.className = isUnit ? 'btn btn-primary active' : 'btn btn-outline-secondary';
            plateBtn.className = !isUnit ? 'btn btn-primary active' : 'btn btn-outline-secondary';
            inputEl.placeholder = isUnit
                ? '¿Y si vendo cada unidad a...?'
                : `¿Y si vendo las ${pieceQuantity} u. a...?`;
        } else {
            toggleWrap.style.display = 'none';
            inputEl.placeholder = '¿Y si lo vendo a...?';
        }
    }

    function updateTargetPriceSimulator() {
        const inputEl = document.getElementById('target-price-input');
        const outEl = document.getElementById('target-price-output');
        const applyBtn = document.getElementById('btn-apply-target-margin');
        const quoteActions = document.getElementById('target-quote-actions');
        if (!inputEl || !outEl || !applyBtn) return;

        if (!state.lastResult) {
            outEl.innerHTML = '';
            applyBtn.disabled = true;
            if (quoteActions) quoteActions.style.display = 'none';
            return;
        }

        const { res, inputs } = state.lastResult;
        syncTargetScopeButtons(res.pieceQuantity);

        const val = parseFloat(inputEl.value);
        if (!Number.isFinite(val) || val <= 0) {
            outEl.innerHTML =
                res.pieceQuantity > 1
                    ? `<small class="text-muted">Escribí un precio ${state.targetPriceScope === 'unit' ? 'por unidad' : `para toda la placa (${res.pieceQuantity} u.)`} para simular y presupuestar a ese valor exacto.</small>`
                    : '<small class="text-muted">Escribí un precio de venta para simular y presupuestar a ese valor exacto.</small>';
            applyBtn.disabled = true;
            if (quoteActions) quoteActions.style.display = 'none';
            return;
        }

        const mlComm = Number.isFinite(inputs.mlCommission) ? inputs.mlCommission : 13;
        const ship = inputs.includeMercadoLibre ? inputs.shippingCost : 0;
        const sim = simulateTargetPrice({
            targetPrice: val,
            totalCost: res.totalCost,
            printBaseCost: res.printBaseCost,
            pieceQuantity: res.pieceQuantity,
            scope: state.targetPriceScope,
            mlCommission: mlComm,
            shippingCost: ship
        });

        const fmt = (v) => formatMoney(v, res.currency);
        applyBtn.disabled = false;
        if (quoteActions) quoteActions.style.display = 'flex';

        const equivLine =
            res.pieceQuantity > 1
                ? `<div class="small text-muted mb-2">${
                      sim.scope === 'unit'
                          ? `Total placa (${res.pieceQuantity} u.): <strong>${fmt(sim.plateTargetPrice)}</strong>`
                          : `Equivale a <strong>${fmt(sim.unitTargetPrice)}</strong> por unidad`
                  }</div>`
                : '';

        const directPrimary =
            res.pieceQuantity > 1 && sim.scope === 'unit'
                ? `${fmt(sim.directProfitPerUnit)} <span class="small font-weight-normal">/u.</span>`
                : fmt(sim.directProfit);
        const directSub =
            res.pieceQuantity > 1
                ? `<div class="text-muted">${
                      sim.scope === 'unit'
                          ? `Placa: ${fmt(sim.directProfit)}`
                          : `Por u.: ${fmt(sim.directProfitPerUnit)}`
                  }</div>`
                : '';

        const mlPrimary =
            res.pieceQuantity > 1 && sim.scope === 'unit'
                ? `${fmt(sim.mlProfitPerUnit)} <span class="small font-weight-normal">/u.</span>`
                : fmt(sim.mlProfit);
        const mlSub =
            res.pieceQuantity > 1
                ? `<div class="text-muted">${
                      sim.scope === 'unit'
                          ? `Placa: ${fmt(sim.mlProfit)}`
                          : `Por u.: ${fmt(sim.mlProfitPerUnit)}`
                  }</div>`
                : '';

        outEl.innerHTML = `
            ${equivLine}
            <div class="target-result-grid">
                <div class="target-result-card ${sim.directProfit >= 0 ? 'is-profit' : 'is-loss'}">
                    <div class="text-muted">Venta Directa</div>
                    <strong class="${sim.directProfit >= 0 ? 'text-success' : 'text-danger'}">${directPrimary}</strong>
                    ${directSub}
                    <div class="text-muted">Margen: <strong>${sim.directMarginPct.toFixed(1)}%</strong></div>
                </div>
                <div class="target-result-card ${sim.mlProfit >= 0 ? 'is-profit' : 'is-loss'}">
                    <div class="text-muted">MercadoLibre (${mlComm}%)</div>
                    <strong class="${sim.mlProfit >= 0 ? 'text-success' : 'text-danger'}">${mlPrimary}</strong>
                    ${mlSub}
                    <div class="text-muted">Margen: <strong>${sim.mlMarginPct.toFixed(1)}%</strong></div>
                </div>
            </div>
        `;
    }

    function getTargetQuoteOverride() {
        if (!state.lastResult) return null;
        const val = parseFloat(document.getElementById('target-price-input')?.value);
        if (!Number.isFinite(val) || val <= 0) return null;
        const { res, inputs } = state.lastResult;
        const targetRes = buildTargetPriceResult(res, val, state.targetPriceScope);
        return { res: targetRes, inputs };
    }

    function applyTargetPriceMargin() {
        const override = getTargetQuoteOverride();
        if (!override) return;

        const val = parseFloat(document.getElementById('target-price-input')?.value);
        state.fixedTargetPrice = { price: val, scope: state.targetPriceScope };
        updateLivePreview();

        if (override.res.netProfit < 0) {
            showNotification('Precio objetivo fijado (atención: está por debajo de tu costo total)', 'warning');
        } else {
            showNotification(`Precio objetivo exacto fijado (${formatMoney(override.res.totalToCharge, override.res.currency)})`, 'success');
        }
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

    // --- Guardar en historial ---
    function calculate() {
        const inputs = readFormInputs();
        if (!validateInputs(inputs, true)) return;

        const res = computeFromInputs(inputs);
        renderResultsPanel(res, inputs);

        const materialSummary = inputs.useMultiFilament
            ? Array.from(new Set(inputs.filaments.map((f) => f.type))).join(', ')
            : state.currentGcode?.materialType || '';

        const calculationData = {
            id: `calc-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            name: inputs.budgetName || 'Sin nombre',
            date: new Date().toLocaleDateString(),
            currency: res.currency,
            slicer: state.currentGcode?.slicer || '',
            materialType: materialSummary,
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
            discountPercent: inputs.discountPercent,
            mercadolibre: res.includeMercadoLibre,
            mlCommission: res.mlCommission,
            shippingCost: res.shippingCost,
            inputs: {
                budgetName: inputs.budgetName,
                printerId: inputs.printerId,
                useMultiFilament: inputs.useMultiFilament,
                filaments: inputs.filaments,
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
                discountPercent: inputs.discountPercent,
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

    // --- Carrito / Presupuesto Multipieza ---
    function addResultToCart(res, inputs) {
        const materialSummary = inputs.useMultiFilament
            ? Array.from(new Set(inputs.filaments.map((f) => f.type))).join(', ')
            : state.currentGcode?.materialType || '';

        const item = {
            id: `cart-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: inputs.budgetName || 'Pieza 3D personalizada',
            quantity: res.pieceQuantity,
            unitPrice: res.pricePerPiece,
            totalPrice: res.totalToCharge,
            currency: res.currency,
            material: materialSummary,
            printTime: inputs.printTimeStr,
            discountPercent: res.discountPercent,
            mercadolibre: res.includeMercadoLibre,
            shippingCost: res.shippingCost,
            dimensions: state.currentGcode?.dimensions || null,
            thumbnailDataUrl: state.currentGcode?.thumbnail?.dataUrl || ''
        };

        state.cart.push(item);
        saveCartSafe();
        renderCart();
        showNotification(`"${item.name}" agregado al pedido multipieza (${formatMoney(item.totalPrice, item.currency)})`, 'success');
    }

    function addCurrentToCart() {
        const inputs = readFormInputs();
        if (!validateInputs(inputs, true)) return;
        const res = computeFromInputs(inputs);
        renderResultsPanel(res, inputs);
        addResultToCart(res, inputs);
    }

    function saveCartSafe() {
        try {
            localStorage.setItem('orderCart', JSON.stringify(state.cart));
        } catch (_) {
            // Si las miniaturas exceden cuota de localStorage, guardar versión liviana sin thumbnails
            const slim = state.cart.map((it) => ({ ...it, thumbnailDataUrl: '' }));
            safeStorageSet('orderCart', JSON.stringify(slim));
        }
    }

    function renderCart() {
        const listEl = document.getElementById('cart-list');
        const countEl = document.getElementById('cart-count');
        const clearBtn = document.getElementById('btn-clear-cart');
        const footerEl = document.getElementById('cart-footer');
        const totalEl = document.getElementById('cart-total-amount');
        if (!listEl) return;

        if (countEl) countEl.textContent = String(state.cart.length);
        if (clearBtn) clearBtn.style.display = state.cart.length > 0 ? 'inline-block' : 'none';
        if (footerEl) footerEl.style.display = state.cart.length > 0 ? 'block' : 'none';

        if (state.cart.length === 0) {
            listEl.innerHTML =
                '<p class="text-muted text-center small mb-0 py-2">Usá <strong>+ Pedido</strong> para combinar varias piezas en un solo presupuesto PDF / WhatsApp.</p>';
            return;
        }

        const grandTotal = state.cart.reduce((acc, it) => acc + (Number(it.totalPrice) || 0), 0);
        const cur = state.cart[0].currency || state.currency;
        if (totalEl) totalEl.textContent = formatMoney(grandTotal, cur);

        listEl.innerHTML = state.cart
            .map((item) => {
                const thumb = item.thumbnailDataUrl
                    ? `<img src="${item.thumbnailDataUrl}" class="cart-item-thumb" alt="">`
                    : '';
                const plural = item.quantity > 1 ? 'piezas' : 'pieza';
                return `
                    <div class="cart-item">
                        ${thumb}
                        <div class="flex-grow-1 min-w-0">
                            <div class="font-weight-bold small text-truncate">${escapeHtml(item.name)}</div>
                            <div class="small text-muted">
                                ${item.quantity} ${plural}${item.material ? ` · ${escapeHtml(item.material)}` : ''}
                                ${item.discountPercent > 0 ? ` · -${item.discountPercent}%` : ''}
                            </div>
                        </div>
                        <div class="text-right">
                            <div class="font-weight-bold small text-success">${formatMoney(item.totalPrice, item.currency)}</div>
                            <button type="button" class="btn btn-link btn-sm text-danger p-0 btn-remove-cart-item" data-cart-id="${escapeHtml(item.id)}" title="Quitar del pedido">Quitar</button>
                        </div>
                    </div>
                `;
            })
            .join('');

        listEl.querySelectorAll('.btn-remove-cart-item').forEach((btn) => {
            btn.addEventListener('click', () => {
                state.cart = state.cart.filter((it) => it.id !== btn.dataset.cartId);
                saveCartSafe();
                renderCart();
            });
        });
    }

    // --- Procesamiento de G-code / .gcode.3mf y vista previa miniatura + popup ---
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
        let printerNote = '';
        if (gcodeInfo.printerModel) {
            printerNote = state.currentGcode.printerMatched
                ? ` · ${state.currentGcode.matchedPrinterName}`
                : ` · ${gcodeInfo.printerModel} → Perfil Promedio`;
        }
        showNotification(`Archivo cargado (${gcodeInfo.slicer}${printerNote})${weightNote}`, 'success');
        return gcodeInfo;
    }

    function renderGcodeSummary(info) {
        const summaryEl = document.getElementById('gcode-summary');
        if (!summaryEl) return;

        const chips = [];
        chips.push(`<span class="meta-chip"><i class="fas fa-layer-group text-primary"></i>${escapeHtml(info.slicer)}</span>`);
        if (info.printerModel) {
            const printerChipLabel = info.printerMatched
                ? info.matchedPrinterName || info.printerModel
                : `${info.printerModel} (Perfil Promedio)`;
            chips.push(`<span class="meta-chip"><i class="fas fa-print text-info"></i>${escapeHtml(printerChipLabel)}</span>`);
        }

        if (Array.isArray(info.filaments) && info.filaments.length > 0) {
            info.filaments.forEach((f) => {
                const dot = f.color
                    ? `<span class="filament-dot-inline" style="background-color:${escapeHtml(f.color)};"></span>`
                    : '<i class="fas fa-circle text-info"></i>';
                chips.push(`<span class="meta-chip">${dot}${escapeHtml(f.type)} ${f.weightG.toFixed(1)} g</span>`);
            });
        } else if (info.materialType) {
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
                <button type="button" class="gcode-thumb-btn" id="open-gcode-preview-btn" data-tooltip="Hacé clic para abrir la vista previa ampliada con todas las especificaciones del archivo.">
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
                    <div class="font-weight-bold text-break">
                        <i class="fas fa-check-circle text-success mr-1"></i>${escapeHtml(info.originalFileName || info.fileName)}
                    </div>
                    <small class="text-muted">${escapeHtml(sourceNote)}</small>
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

    function redrawPreview3DCanvas() {
        const canvas = document.getElementById('preview-modal-canvas');
        if (!canvas || !state.preview3d.geometry || !global.GcodeParser?.drawToolpathOnCanvas) return;
        global.GcodeParser.drawToolpathOnCanvas(canvas, state.preview3d.geometry, state.preview3d);
    }

    function openGcodePreviewModal(info) {
        if (!info || !info.thumbnail) return;
        const modal = document.getElementById('gcode-preview-modal');
        const img = document.getElementById('preview-modal-img');
        const canvas = document.getElementById('preview-modal-canvas');
        const controls3d = document.getElementById('preview-3d-controls');
        const title = document.getElementById('preview-modal-title');
        const source = document.getElementById('preview-modal-source');
        const meta = document.getElementById('preview-modal-meta');
        if (!modal || !img) return;

        title.textContent = info.fileName || info.originalFileName || 'Vista previa del G-code';

        const useInteractive3D = Boolean(
            info.geometry && info.thumbnail.source === 'rendered' && canvas && global.GcodeParser?.drawToolpathOnCanvas
        );

        if (useInteractive3D) {
            img.style.display = 'none';
            canvas.style.display = 'block';
            if (controls3d) controls3d.style.display = 'flex';
            state.preview3d = { yaw: Math.PI / 4, pitch: 0.55, zoom: 1, geometry: info.geometry };
            redrawPreview3DCanvas();
            source.textContent = `Visor 3D interactivo generado desde trayectorias G-code (${info.slicer})`;
        } else {
            if (canvas) canvas.style.display = 'none';
            if (controls3d) controls3d.style.display = 'none';
            img.style.display = 'block';
            img.src = info.thumbnail.dataUrl;
            state.preview3d.geometry = null;
            source.textContent =
                info.thumbnail.source === 'embedded'
                    ? `Miniatura embebida por ${info.slicer} (${info.thumbnail.width || '?'}×${info.thumbnail.height || '?'} px)`
                    : `Vista previa 3D generada desde trayectorias G-code (${info.slicer})`;
        }

        const chips = [];
        chips.push(`<span class="meta-chip"><strong>Slicer:</strong> ${escapeHtml(info.slicer)}</span>`);
        if (info.printerModel) {
            chips.push(`<span class="meta-chip"><strong>Impresora:</strong> ${escapeHtml(info.printerModel)}</span>`);
        }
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

        // Detección automática de perfil de impresora (o Perfil Promedio si no está en la lista)
        if (info.printerModel) {
            const match = matchPrinterProfile(info.printerModel, state.printers);
            if (state.currentGcode) {
                state.currentGcode.printerMatched = match.matched;
                state.currentGcode.matchedPrinterName = match.printer ? match.printer.name : '';
            }
            if (match.printer) {
                applyPrinterProfile(match.printer.id, true);
            }
        }

        const mfToggle = document.getElementById('multifilament-toggle');
        if (mfToggle) {
            if (Array.isArray(info.filaments) && info.filaments.length > 1) {
                state.multiFilaments = info.filaments.map((f) => ({
                    id: f.id,
                    type: f.type || 'PLA',
                    color: f.color || '#3b82f6',
                    weightG: f.weightG,
                    costPerKg: guessPresetCostForType(f.type)
                }));
                mfToggle.checked = true;
                syncMultiFilamentVisibility();
            } else {
                mfToggle.checked = false;
                if (Array.isArray(info.filaments) && info.filaments.length === 1) {
                    state.multiFilaments = info.filaments.map((f) => ({
                        id: f.id,
                        type: f.type || 'PLA',
                        color: f.color || '#3b82f6',
                        weightG: f.weightG,
                        costPerKg: guessPresetCostForType(f.type)
                    }));
                }
                syncMultiFilamentVisibility();
            }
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

    // --- Branding ---
    function applyBrandingToHeader() {
        applyBrandAccentColor(state.branding.accentColor || '#3b82f6');
        const titleEl = document.getElementById('header-brand-title');
        const subEl = document.getElementById('header-brand-subtitle');
        const iconEl = document.getElementById('header-brand-icon');
        if (!titleEl || !subEl || !iconEl) return;

        if (state.branding.name) {
            titleEl.textContent = state.branding.name;
            subEl.textContent = 'Calculadora de Costos y Presupuestos 3D';
        } else {
            titleEl.textContent = 'Calculadora de Costos 3D';
            subEl.textContent = 'Presupuestos, análisis de G-code / .3mf y márgenes de venta';
        }

        if (state.branding.logoDataUrl) {
            iconEl.innerHTML = `<img src="${state.branding.logoDataUrl}" alt="Logo">`;
        } else {
            iconEl.innerHTML = '<i class="fas fa-cube"></i>';
        }
    }

    function resizeImageFileToDataUrl(file, maxSize = 180) {
        return new Promise((resolve, reject) => {
            const reader = new FileReader();
            reader.onload = (e) => {
                const img = new Image();
                img.onload = () => {
                    const scale = Math.min(1, maxSize / Math.max(img.width, img.height));
                    const w = Math.max(1, Math.round(img.width * scale));
                    const h = Math.max(1, Math.round(img.height * scale));
                    const canvas = document.createElement('canvas');
                    canvas.width = w;
                    canvas.height = h;
                    const ctx = canvas.getContext('2d');
                    ctx.drawImage(img, 0, 0, w, h);
                    resolve(canvas.toDataURL('image/png'));
                };
                img.onerror = () => reject(new Error('No se pudo leer la imagen'));
                img.src = e.target.result;
            };
            reader.onerror = () => reject(new Error('Error leyendo el archivo'));
            reader.readAsDataURL(file);
        });
    }

    // --- Exportar PDF (Individual y Multipieza con Branding) + Copiar / WhatsApp ---
    function getBrandingFooterLines() {
        const b = state.branding;
        const lines = [];
        if (b.deposit) lines.push(`💳 *Condiciones:* ${b.deposit}`);
        const days = Math.max(1, parseInt(b.validityDays, 10) || 7);
        lines.push(`⏳ _Presupuesto válido por ${days} días._`);
        const contactParts = [b.contact, b.social].filter(Boolean);
        if (contactParts.length > 0) lines.push(`📲 ${contactParts.join(' · ')}`);
        return lines;
    }

    function buildClientSummaryText(customPayload = null) {
        const payload = customPayload || state.lastResult;
        if (!payload) return '';
        const { res, inputs } = payload;
        const fmt = (v) => formatMoney(v, res.currency);
        const title = inputs.budgetName || 'Impresión 3D personalizada';
        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';
        const headerBrand = state.branding.name ? ` — *${state.branding.name}*` : '';

        const lines = [
            `🖨️ *Presupuesto de Impresión 3D*${headerBrand}`,
            `📦 *Trabajo:* ${title}`,
            `🔢 *Cantidad:* ${res.pieceQuantity} ${plural}`
        ];

        const matText = inputs.useMultiFilament
            ? Array.from(new Set(inputs.filaments.map((f) => f.type))).join(', ')
            : state.currentGcode?.materialType || '';
        if (matText) lines.push(`🧵 *Material:* ${matText}`);

        if (state.currentGcode?.dimensions && state.currentGcode.dimensions.x > 0) {
            const d = state.currentGcode.dimensions;
            lines.push(`📐 *Dimensiones aprox.:* ${d.x.toFixed(0)} × ${d.y.toFixed(0)} × ${d.z.toFixed(0)} mm`);
        }
        if (res.pieceQuantity > 1) {
            lines.push(`💵 *Precio unitario:* ${fmt(res.pricePerPiece)}`);
        }
        if (res.discountPercent > 0) {
            lines.push(`🏷️ *Descuento aplicado:* ${res.discountPercent}%`);
        }
        if (res.includeMercadoLibre && res.shippingCost > 0) {
            lines.push(`🚚 *Incluye envío estimado*`);
        }
        lines.push(`✅ *Total a abonar:* ${fmt(res.totalToCharge)}`);
        lines.push(...getBrandingFooterLines());

        return lines.join('\n');
    }

    function buildCartSummaryText() {
        if (state.cart.length === 0) return '';
        const headerBrand = state.branding.name ? ` — *${state.branding.name}*` : '';
        const cur = state.cart[0].currency || state.currency;
        const grandTotal = state.cart.reduce((acc, it) => acc + (Number(it.totalPrice) || 0), 0);

        const lines = [`🖨️ *Presupuesto de Impresión 3D*${headerBrand}`, ''];
        state.cart.forEach((it, i) => {
            const plural = it.quantity > 1 ? 'piezas' : 'pieza';
            const mat = it.material ? ` (${it.material})` : '';
            const disc = it.discountPercent > 0 ? ` [-${it.discountPercent}%]` : '';
            lines.push(
                `${i + 1}. *${it.name}*${mat} — ${it.quantity} ${plural}${disc}: *${formatMoney(it.totalPrice, it.currency)}*`
            );
        });
        lines.push('');
        lines.push(`✅ *TOTAL DEL PEDIDO:* ${formatMoney(grandTotal, cur)}`);
        lines.push(...getBrandingFooterLines());
        return lines.join('\n');
    }

    async function copyTextToClipboard(text, successMsg) {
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
            showNotification(successMsg, 'success');
        } catch (_) {
            showNotification('No se pudo copiar al portapapeles', 'danger');
        }
    }

    function openWhatsAppWithText(text) {
        if (!text) return;
        window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank', 'noopener,noreferrer');
    }

    function drawPdfBrandHeader(doc, pageW, margin) {
        const b = state.branding;
        const accent = hexToRgb(b.accentColor || '#3b82f6');

        // Franja superior con color de marca + cabecera oscura estudio
        doc.setFillColor(accent.r, accent.g, accent.b);
        doc.rect(0, 0, pageW, 4, 'F');
        doc.setFillColor(15, 23, 42);
        doc.rect(0, 4, pageW, 38, 'F');

        let textX = margin;
        if (b.logoDataUrl) {
            try {
                doc.setFillColor(255, 255, 255);
                doc.roundedRect(margin, 10, 24, 24, 3, 3, 'F');
                doc.addImage(b.logoDataUrl, 'PNG', margin + 1.5, 11.5, 21, 21, undefined, 'FAST');
                textX = margin + 30;
            } catch (_) {}
        }

        doc.setTextColor(255, 255, 255);
        doc.setFontSize(17);
        doc.setFont(undefined, 'bold');
        doc.text(b.name ? b.name.toUpperCase() : 'PRESUPUESTO DE IMPRESION 3D', textX, 20);

        doc.setFontSize(9.5);
        doc.setFont(undefined, 'normal');
        const subLine = b.name
            ? `Presupuesto de Impresion 3D  ·  Fecha: ${new Date().toLocaleDateString()}`
            : `Fecha: ${new Date().toLocaleDateString()}`;
        doc.text(subLine, textX, 27);

        const contactLine = [b.contact, b.social].filter(Boolean).join('  |  ');
        if (contactLine) {
            doc.setTextColor(148, 163, 184);
            doc.text(contactLine, textX, 34);
        }
    }

    function drawPdfBrandFooter(doc, margin) {
        const b = state.branding;
        const pageW = doc.internal.pageSize.getWidth();
        const days = Math.max(1, parseInt(b.validityDays, 10) || 7);

        doc.setDrawColor(226, 232, 240);
        doc.line(margin, 260, pageW - margin, 260);

        doc.setFont(undefined, 'normal');
        doc.setFontSize(9);
        doc.setTextColor(100, 116, 139);
        let fy = 267;
        if (b.deposit) {
            doc.setFont(undefined, 'bold');
            doc.setTextColor(51, 65, 85);
            doc.text(`Condiciones de pago: ${b.deposit}`, margin, fy);
            doc.setFont(undefined, 'normal');
            doc.setTextColor(100, 116, 139);
            fy += 5.5;
        }
        const notes = b.notes ? ` · ${b.notes}` : '';
        doc.text(`Presupuesto valido por ${days} dias${notes}`, margin, fy);
    }

    function exportClientPDF(customPayload = null) {
        const payload = customPayload || state.lastResult;
        if (!payload) return;
        if (!global.jspdf || !global.jspdf.jsPDF) {
            showNotification('La librería jsPDF no está disponible', 'danger');
            return;
        }

        const { res, inputs } = payload;
        const fmt = (v) => formatMoney(v, res.currency);
        const { jsPDF } = global.jspdf;
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });

        const pageW = doc.internal.pageSize.getWidth();
        const margin = 18;
        drawPdfBrandHeader(doc, pageW, margin);

        let y = 50;
        const hasThumb = Boolean(state.currentGcode?.thumbnail?.dataUrl);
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

        doc.setFontSize(10);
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

        const matText = inputs.useMultiFilament
            ? Array.from(new Set(inputs.filaments.map((f) => f.type))).join(', ')
            : state.currentGcode?.materialType || '';
        if (matText) {
            doc.text(`Material: ${matText}`, margin, y);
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

        y = Math.max(y + 10, hasThumb ? 110 : y + 10);

        const accent = hexToRgb(state.branding.accentColor || '#3b82f6');
        const boxH = 36 + (res.pieceQuantity > 1 ? 9 : 0) + (res.discountPercent > 0 ? 7 : 0);
        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(accent.r, accent.g, accent.b);
        doc.setLineWidth(0.6);
        doc.roundedRect(margin, y, pageW - margin * 2, boxH, 3.5, 3.5, 'FD');
        doc.setLineWidth(0.2);

        let boxY = y + 11;
        doc.setFontSize(11);
        doc.setTextColor(51, 65, 85);
        if (res.pieceQuantity > 1) {
            doc.text('Precio por unidad:', margin + 8, boxY);
            doc.setFont(undefined, 'bold');
            doc.text(fmt(res.pricePerPiece), pageW - margin - 8, boxY, { align: 'right' });
            doc.setFont(undefined, 'normal');
            boxY += 9;
        }
        if (res.discountPercent > 0) {
            doc.setFontSize(10);
            doc.text(`* Incluye descuento comercial del ${res.discountPercent}%`, margin + 8, boxY);
            boxY += 7;
        }
        if (res.includeMercadoLibre && res.shippingCost > 0) {
            doc.setFontSize(10);
            doc.text('* Incluye costos de envio y publicacion', margin + 8, boxY);
            boxY += 6;
        }

        doc.setFontSize(14);
        doc.setTextColor(accent.r, accent.g, accent.b);
        doc.setFont(undefined, 'bold');
        doc.text('TOTAL A ABONAR:', margin + 8, boxY + 5);
        doc.text(fmt(res.totalToCharge), pageW - margin - 8, boxY + 5, { align: 'right' });

        drawPdfBrandFooter(doc, margin);

        const safeFile =
            budgetTitle.toLowerCase().replace(/[^a-z0-9]+/gi, '_').replace(/^_|_$/g, '') || 'presupuesto';
        doc.save(`presupuesto_${safeFile}.pdf`);
        showNotification('PDF de presupuesto descargado', 'success');
    }

    function exportCartPDF() {
        if (state.cart.length === 0) return;
        if (!global.jspdf || !global.jspdf.jsPDF) {
            showNotification('La librería jsPDF no está disponible', 'danger');
            return;
        }

        const { jsPDF } = global.jspdf;
        const doc = new jsPDF({ unit: 'mm', format: 'a4' });
        const pageW = doc.internal.pageSize.getWidth();
        const margin = 18;

        drawPdfBrandHeader(doc, pageW, margin);

        let y = 50;
        doc.setFontSize(12);
        doc.setTextColor(15, 23, 42);
        doc.setFont(undefined, 'bold');
        doc.text('DETALLE DEL PEDIDO', margin, y);
        y += 8;

        // Cabecera de tabla
        doc.setFillColor(241, 245, 249);
        doc.rect(margin, y - 5, pageW - margin * 2, 8, 'F');
        doc.setFontSize(9.5);
        doc.setTextColor(71, 85, 105);
        doc.text('Pieza / Descripcion', margin + 3, y);
        doc.text('Cant.', pageW - margin - 62, y, { align: 'right' });
        doc.text('Unitario', pageW - margin - 34, y, { align: 'right' });
        doc.text('Subtotal', pageW - margin - 3, y, { align: 'right' });
        y += 8;

        doc.setFont(undefined, 'normal');
        doc.setTextColor(15, 23, 42);

        state.cart.forEach((item, idx) => {
            if (y > 240) {
                doc.addPage();
                y = 24;
            }
            const desc = item.material ? `${item.name} (${item.material})` : item.name;
            const lines = doc.splitTextToSize(desc, pageW - margin * 2 - 75);
            const rowH = Math.max(8, lines.length * 5.2 + 3);
            if (idx % 2 === 1) {
                doc.setFillColor(248, 250, 252);
                doc.rect(margin, y - 5, pageW - margin * 2, rowH, 'F');
            }
            doc.text(lines, margin + 3, y);
            doc.text(String(item.quantity), pageW - margin - 62, y, { align: 'right' });
            doc.text(formatMoney(item.unitPrice, item.currency), pageW - margin - 34, y, { align: 'right' });
            doc.setFont(undefined, 'bold');
            doc.text(formatMoney(item.totalPrice, item.currency), pageW - margin - 3, y, { align: 'right' });
            doc.setFont(undefined, 'normal');

            doc.setDrawColor(226, 232, 240);
            doc.line(margin, y + rowH - 4.5, pageW - margin, y + rowH - 4.5);
            y += rowH;
        });

        y += 6;
        const cur = state.cart[0].currency || state.currency;
        const grandTotal = state.cart.reduce((acc, it) => acc + (Number(it.totalPrice) || 0), 0);
        const accent = hexToRgb(state.branding.accentColor || '#3b82f6');

        doc.setFillColor(248, 250, 252);
        doc.setDrawColor(accent.r, accent.g, accent.b);
        doc.setLineWidth(0.6);
        doc.roundedRect(margin, y, pageW - margin * 2, 16, 3.5, 3.5, 'FD');
        doc.setLineWidth(0.2);
        doc.setFontSize(13);
        doc.setTextColor(accent.r, accent.g, accent.b);
        doc.setFont(undefined, 'bold');
        doc.text('TOTAL DEL PEDIDO:', margin + 6, y + 10.5);
        doc.text(formatMoney(grandTotal, cur), pageW - margin - 6, y + 10.5, { align: 'right' });

        drawPdfBrandFooter(doc, margin);
        doc.save(`presupuesto_pedido_${new Date().toISOString().slice(0, 10)}.pdf`);
        showNotification('PDF del pedido multipieza descargado', 'success');
    }

    // --- Backup y Restauración JSON ---
    function exportBackupJSON() {
        const payload = {
            app: 'Calculadora3D',
            version: 2,
            exportedAt: new Date().toISOString(),
            currency: state.currency,
            theme: state.theme,
            selectedPrinterId: state.selectedPrinterId,
            userSettings: state.userSettings,
            presets: state.presets,
            printers: state.printers,
            branding: state.branding,
            cart: state.cart,
            savedCalculations: state.savedCalculations
        };

        const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `calculadora3d_backup_${new Date().toISOString().slice(0, 10)}.json`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        showNotification('Backup JSON descargado correctamente', 'success');
    }

    async function importBackupJSON(file) {
        if (!file) return;
        try {
            const text = await file.text();
            const data = JSON.parse(text);
            if (!data || typeof data !== 'object' || (!Array.isArray(data.presets) && !Array.isArray(data.savedCalculations) && !Array.isArray(data.printers))) {
                throw new Error('El archivo no parece un backup válido de Calculadora 3D');
            }

            if (Array.isArray(data.presets) && data.presets.length > 0) {
                state.presets = data.presets;
                safeStorageSet('materialPresets', JSON.stringify(state.presets));
            }
            if (Array.isArray(data.printers) && data.printers.length > 0) {
                state.printers = data.printers;
                safeStorageSet('printerProfiles', JSON.stringify(state.printers));
            }
            if (data.selectedPrinterId) {
                state.selectedPrinterId = data.selectedPrinterId;
                safeStorageSet('selectedPrinterId', state.selectedPrinterId);
            }
            if (data.branding && typeof data.branding === 'object') {
                state.branding = { ...DEFAULT_BRANDING, ...data.branding };
                safeStorageSet('businessBranding', JSON.stringify(state.branding));
            }
            if (data.userSettings && typeof data.userSettings === 'object') {
                state.userSettings = { ...DEFAULT_USER_SETTINGS, ...data.userSettings };
                safeStorageSet('userDefaultSettings', JSON.stringify(state.userSettings));
            }
            if (Array.isArray(data.savedCalculations)) {
                state.savedCalculations = data.savedCalculations;
                safeStorageSet('savedCalculations', JSON.stringify(state.savedCalculations));
            }
            if (Array.isArray(data.cart)) {
                state.cart = data.cart;
                saveCartSafe();
            }
            if (data.currency && CURRENCIES[data.currency]) {
                setCurrency(data.currency);
            }
            if (data.theme) {
                applyTheme(data.theme);
            }

            applyBrandingToHeader();
            renderPrinterSelector();
            applyUserDefaultsToForm({ keepPieceData: true });
            renderPresetButtons();
            renderCart();
            displaySavedCalculations();
            updateLivePreview();
            closeAllModals();
            showNotification('Backup restaurado correctamente', 'success');
        } catch (err) {
            showNotification(`Error al importar backup: ${err.message}`, 'danger');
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
        document.getElementById('error-margin').value = preset.errorMargin;
        renderPresetButtons();
        updateLivePreview();
        showNotification(`Preset de ${preset.name} cargado`, 'success');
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
                    <input type="text" class="form-control form-control-sm preset-edit-name" value="${escapeHtml(p.name)}">
                    <input type="number" class="form-control form-control-sm preset-edit-cost" value="${p.cost}" min="0" step="any">
                    <input type="number" class="form-control form-control-sm preset-edit-watts" value="${p.printerWattage}" min="0" step="any">
                    <input type="number" class="form-control form-control-sm preset-edit-error" value="${p.errorMargin}" min="0" step="any">
                    <button type="button" class="btn btn-sm btn-outline-danger preset-delete-btn" data-idx="${idx}" ${state.draftPresets.length <= 1 ? 'disabled' : ''}>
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
            const orig = state.draftPresets[idx] || { id: `custom-${Date.now()}-${idx}` };
            updated.push({
                id: orig.id,
                name: row.querySelector('.preset-edit-name').value.trim() || orig.name,
                cost: Math.max(0, parseFloat(row.querySelector('.preset-edit-cost').value) || 0),
                printerWattage: Math.max(0, parseFloat(row.querySelector('.preset-edit-watts').value) || 0),
                errorMargin: Math.max(0, parseFloat(row.querySelector('.preset-edit-error').value) || 0)
            });
        });
        state.draftPresets = updated;
    }

    // --- Editor de Impresoras ---
    function renderPrintersEditorRows() {
        const listEl = document.getElementById('printers-editor-list');
        if (!listEl) return;

        const searchQuery = (document.getElementById('printers-modal-search')?.value || '').trim().toLowerCase();

        const header = `
            <div class="printer-editor-row preset-editor-header">
                <span>Impresora</span>
                <span>Watts</span>
                <span>Precio</span>
                <span>Vida (h)</span>
                <span>Amort./h</span>
                <span></span>
            </div>
        `;

        const rows = state.draftPrinters
            .map((p, idx) => {
                const hay = `${p.name || ''} ${p.brand || ''} ${p.notes || ''}`.toLowerCase();
                if (searchQuery && !hay.includes(searchQuery)) return '';
                const dep = getPrinterDepreciationPerHour(p);
                return `
                    <div class="printer-editor-row" data-pidx="${idx}">
                        <input type="text" class="form-control form-control-sm pr-edit-name" value="${escapeHtml(p.name)}">
                        <input type="number" class="form-control form-control-sm pr-edit-watts" value="${p.watts}" min="0" step="any">
                        <input type="number" class="form-control form-control-sm pr-edit-price" value="${p.price}" min="0" step="any">
                        <input type="number" class="form-control form-control-sm pr-edit-hours" value="${p.lifespanHours}" min="1" step="any">
                        <small class="text-success font-weight-bold pr-edit-dep text-nowrap">${formatMoney(dep)}</small>
                        <button type="button" class="btn btn-sm btn-outline-danger pr-delete-btn" data-pidx="${idx}" ${state.draftPrinters.length <= 1 ? 'disabled' : ''}>
                            <i class="fas fa-trash"></i>
                        </button>
                    </div>
                `;
            })
            .join('');

        listEl.innerHTML = header + (rows || '<p class="text-muted small text-center py-2 mb-0">No se encontraron impresoras con ese filtro.</p>');

        listEl.querySelectorAll('.printer-editor-row[data-pidx]').forEach((row) => {
            const idx = parseInt(row.dataset.pidx, 10);
            const syncSingle = () => {
                const target = state.draftPrinters[idx];
                if (!target) return;
                target.name = row.querySelector('.pr-edit-name').value.trim() || target.name;
                target.watts = Math.max(0, parseFloat(row.querySelector('.pr-edit-watts').value) || 0);
                target.price = Math.max(0, parseFloat(row.querySelector('.pr-edit-price').value) || 0);
                target.lifespanHours = Math.max(1, parseFloat(row.querySelector('.pr-edit-hours').value) || 3500);
                row.querySelector('.pr-edit-dep').textContent = formatMoney(target.price / target.lifespanHours);
            };
            row.querySelectorAll('input').forEach((inp) => inp.addEventListener('input', syncSingle));
        });

        listEl.querySelectorAll('.pr-delete-btn').forEach((btn) => {
            btn.addEventListener('click', () => {
                const idx = parseInt(btn.dataset.pidx, 10);
                if (state.draftPrinters.length > 1) {
                    state.draftPrinters.splice(idx, 1);
                    renderPrintersEditorRows();
                }
            });
        });
    }

    function syncDraftPrintersFromDOM() {
        const listEl = document.getElementById('printers-editor-list');
        if (!listEl) return;
        listEl.querySelectorAll('.printer-editor-row[data-pidx]').forEach((row) => {
            const idx = parseInt(row.dataset.pidx, 10);
            const orig = state.draftPrinters[idx];
            if (!orig) return;
            orig.name = row.querySelector('.pr-edit-name').value.trim() || orig.name;
            orig.watts = Math.max(0, parseFloat(row.querySelector('.pr-edit-watts').value) || 0);
            orig.price = Math.max(0, parseFloat(row.querySelector('.pr-edit-price').value) || 0);
            orig.lifespanHours = Math.max(1, parseFloat(row.querySelector('.pr-edit-hours').value) || 3500);
        });
    }

    // --- Historial ---
    function displaySavedCalculations() {
        const calculationsList = document.getElementById('calculations-list');
        const countBadge = document.getElementById('history-count');
        const clearBtn = document.getElementById('btn-clear-history');
        const searchGroup = document.getElementById('history-search-group');
        const searchInput = document.getElementById('history-search');
        if (!calculationsList) return;

        const totalCount = state.savedCalculations.length;
        const statsEl = document.getElementById('history-stats');
        if (countBadge) countBadge.textContent = String(totalCount);
        if (clearBtn) clearBtn.style.display = totalCount > 0 ? 'inline-block' : 'none';
        if (searchGroup) searchGroup.style.display = totalCount > 0 ? 'flex' : 'none';

        if (statsEl) {
            if (totalCount > 0) {
                const sameCur = state.savedCalculations.filter((c) => (c.currency || 'ARS') === state.currency);
                const listForStats = sameCur.length > 0 ? sameCur : state.savedCalculations;
                const statCur = listForStats[0].currency || state.currency;
                const sumQuoted = listForStats.reduce((acc, c) => acc + (Number(c.totalToCharge) || 0), 0);
                const avgProfit =
                    listForStats.reduce((acc, c) => acc + (Number(c.netProfit) || (Number(c.totalToCharge) - Number(c.totalCost)) || 0), 0) /
                    listForStats.length;
                statsEl.innerHTML = `
                    <div class="history-stat-box">
                        <small>Total cotizado</small>
                        <strong>${formatMoney(sumQuoted, statCur)}</strong>
                    </div>
                    <div class="history-stat-box">
                        <small>Ganancia prom.</small>
                        <strong class="text-success">${formatMoney(avgProfit, statCur)}</strong>
                    </div>
                `;
                statsEl.style.display = 'grid';
            } else {
                statsEl.style.display = 'none';
            }
        }

        if (totalCount === 0) {
            calculationsList.innerHTML =
                '<p class="text-muted text-center small mb-0 py-3">Todavía no guardaste presupuestos.</p>';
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
            calculationsList.innerHTML =
                '<p class="text-muted text-center small mb-0 py-3">No hay resultados para esa búsqueda.</p>';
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
                                ${calc.discountPercent > 0 ? ` · -${calc.discountPercent}%` : ''}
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
                                    ? `<button type="button" class="btn btn-sm btn-outline-primary py-0 px-2 btn-load-calc" data-calc-id="${escapeHtml(calc.id)}" data-tooltip="Vuelve a cargar todos los valores de este presupuesto en el formulario para editarlo o recotizarlo."><i class="fas fa-upload mr-1"></i>Cargar</button>`
                                    : ''
                            }
                            <button type="button" class="btn btn-sm btn-outline-danger py-0 px-2 btn-delete-calc" data-calc-id="${escapeHtml(calc.id)}" data-tooltip="Elimina este presupuesto del historial guardado."><i class="fas fa-trash-alt mr-1"></i>Eliminar</button>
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
        if (inp.currency && CURRENCIES[inp.currency]) setCurrency(inp.currency);
        if (inp.printerId && state.printers.some((p) => p.id === inp.printerId)) {
            state.selectedPrinterId = inp.printerId;
            renderPrinterSelector();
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
        document.getElementById('error-margin').value = inp.errorMargin ?? 5;
        document.getElementById('profit-margin').value = inp.profitMargin ?? 400;
        document.getElementById('discount-percent').value = inp.discountPercent ?? 0;

        const mfToggle = document.getElementById('multifilament-toggle');
        if (mfToggle) {
            mfToggle.checked = Boolean(inp.useMultiFilament && Array.isArray(inp.filaments) && inp.filaments.length > 0);
            if (mfToggle.checked) state.multiFilaments = inp.filaments.map((f) => ({ ...f }));
            syncMultiFilamentVisibility();
        }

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
        switchRightTab('summary');
        window.scrollTo({ top: 0, behavior: 'smooth' });
        showNotification(`Presupuesto "${calc.name}" cargado en el formulario`, 'info');
    }

    function deleteSavedCalculation(id) {
        state.savedCalculations = state.savedCalculations.filter((c) => c.id !== id);
        safeStorageSet('savedCalculations', JSON.stringify(state.savedCalculations));
        displaySavedCalculations();
        showNotification('Cálculo eliminado del historial', 'info');
    }

    // --- Moneda, tema, modales y notificaciones ---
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

        renderPrinterSelector();
        renderCart();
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
        if (label) label.textContent = state.theme === 'light' ? 'Modo Oscuro' : 'Modo Claro';
    }

    function switchRightTab(tabName) {
        state.activeRightTab = tabName;
        document.querySelectorAll('#right-panel-tabs .studio-tab').forEach((btn) => {
            const active = btn.dataset.tab === tabName;
            btn.classList.toggle('active', active);
            btn.setAttribute('aria-selected', String(active));
        });
        ['summary', 'cart', 'history'].forEach((name) => {
            const pane = document.getElementById(`tab-pane-${name}`);
            if (pane) pane.classList.toggle('active', name === tabName);
        });
    }

    function openModal(id) {
        const modal = document.getElementById(id);
        if (modal) {
            modal.style.display = 'flex';
            document.body.style.overflow = 'hidden';
        }
    }

    function closeAllModals() {
        ['gcode-preview-modal', 'presets-modal', 'printers-modal', 'branding-modal', 'backup-modal', 'settings-modal'].forEach((id) => {
            const el = document.getElementById(id);
            if (el) el.style.display = 'none';
        });
        document.body.style.overflow = '';
    }

    // --- Valores por Defecto del Usuario ---
    function applyUserDefaultsToForm({ keepPieceData = false } = {}) {
        const s = state.userSettings;
        if (s.currency && CURRENCIES[s.currency]) {
            state.currency = s.currency;
            safeStorageSet('selectedCurrency', s.currency);
            const selector = document.getElementById('currency-selector');
            if (selector) selector.value = s.currency;
            document.querySelectorAll('.currency-label').forEach((el) => {
                el.textContent = CURRENCIES[s.currency].symbol;
            });
        }

        const printerId = state.printers.some((p) => p.id === s.printerId)
            ? s.printerId
            : state.printers[0]?.id;
        if (printerId) {
            state.selectedPrinterId = printerId;
            safeStorageSet('selectedPrinterId', printerId);
            const pSel = document.getElementById('printer-profile');
            if (pSel) pSel.value = printerId;
            const printer = state.printers.find((p) => p.id === printerId);
            if (printer) {
                document.getElementById('printer-wattage').value = printer.watts;
                document.getElementById('depreciation-cost').value = Math.round(getPrinterDepreciationPerHour(printer));
            }
            updatePrinterInfoHint();
        }

        document.getElementById('material-cost').value = s.materialCost;
        document.getElementById('electricity-cost').value = s.electricityCost;
        document.getElementById('consumables-cost').value = s.consumablesCost;
        document.getElementById('labor-cost').value = s.laborCost;
        document.getElementById('error-margin').value = s.errorMargin;
        document.getElementById('profit-margin').value = s.profitMargin;
        document.getElementById('discount-percent').value = s.discountPercent;

        const mlToggle = document.getElementById('ml-toggle');
        const mlOptions = document.getElementById('ml-options');
        if (mlToggle && mlOptions) {
            mlToggle.checked = Boolean(s.includeMercadoLibre);
            mlOptions.style.display = mlToggle.checked ? 'block' : 'none';
        }
        document.getElementById('ml-commission').value = s.mlCommission;
        document.getElementById('shipping-cost').value = s.shippingCost;

        if (!keepPieceData) {
            state.currentGcode = null;
            state.multiFilaments = [];
            state.activePresetId = null;
            state.fixedTargetPrice = null;
            renderPresetButtons();

            const summaryEl = document.getElementById('gcode-summary');
            if (summaryEl) summaryEl.style.display = 'none';

            document.getElementById('budget-name').value = '';
            document.getElementById('material-weight').value = 0;
            document.getElementById('print-time').value = '00:00:00';

            const mfToggle = document.getElementById('multifilament-toggle');
            if (mfToggle) {
                mfToggle.checked = false;
                syncMultiFilamentVisibility();
            }

            const qtyToggle = document.getElementById('quantity-toggle');
            const qtyGroup = document.getElementById('quantity-input-group');
            if (qtyToggle && qtyGroup) {
                qtyToggle.checked = false;
                qtyGroup.style.display = 'none';
                document.getElementById('piece-quantity').value = 1;
            }

            const targetInput = document.getElementById('target-price-input');
            if (targetInput) targetInput.value = '';
        }

        updateLivePreview();
    }

    function fillSettingsModalFields(s) {
        const defPrinterSel = document.getElementById('def-printer-id');
        if (defPrinterSel) {
            defPrinterSel.innerHTML = buildGroupedPrinterOptionsHtml(false);
            defPrinterSel.value = state.printers.some((p) => p.id === s.printerId)
                ? s.printerId
                : state.printers[0]?.id || '';
        }
        document.getElementById('def-currency').value = CURRENCIES[s.currency] ? s.currency : 'ARS';
        document.getElementById('def-material-cost').value = s.materialCost;
        document.getElementById('def-electricity-cost').value = s.electricityCost;
        document.getElementById('def-consumables-cost').value = s.consumablesCost;
        document.getElementById('def-labor-cost').value = s.laborCost;
        document.getElementById('def-error-margin').value = s.errorMargin;
        document.getElementById('def-profit-margin').value = s.profitMargin;
        document.getElementById('def-discount-percent').value = s.discountPercent;
        document.getElementById('def-rounding-mode').value = s.roundingMode || 'auto';
        document.getElementById('def-ml-enabled').checked = Boolean(s.includeMercadoLibre);
        document.getElementById('def-ml-commission').value = s.mlCommission;
        document.getElementById('def-shipping-cost').value = s.shippingCost;
    }

    function openSettingsModal() {
        fillSettingsModalFields(state.userSettings);
        openModal('settings-modal');
    }

    function clearValidationErrors() {
        document.querySelectorAll('#cost-calculator .is-invalid').forEach((el) => el.classList.remove('is-invalid'));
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
        notification.style.top = '20px';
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

    // --- Registro PWA (Service Worker + prompt de instalación) ---
    function initPWA() {
        if (typeof window === 'undefined' || typeof navigator === 'undefined') return;
        if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost' || location.hostname === '127.0.0.1')) {
            navigator.serviceWorker.register('./sw.js').catch(() => {});
        }

        window.addEventListener('beforeinstallprompt', (e) => {
            e.preventDefault();
            state.deferredInstallPrompt = e;
            const installBtn = document.getElementById('btn-install-pwa');
            if (installBtn) installBtn.style.display = 'inline-block';
        });
    }

    // --- Tooltips nativos sin dependencias (hover en PC, focus/tap en móvil, funciona offline) ---
    function initCustomTooltips() {
        if (typeof document === 'undefined') return;

        // Mover title -> data-tooltip para evitar doble tooltip nativo del navegador
        document.querySelectorAll('[data-toggle="tooltip"]').forEach((el) => {
            const txt = el.getAttribute('title');
            if (txt) {
                el.setAttribute('data-tooltip', txt);
                el.removeAttribute('title');
            }
        });

        let tipEl = document.getElementById('app-floating-tooltip');
        if (!tipEl) {
            tipEl = document.createElement('div');
            tipEl.id = 'app-floating-tooltip';
            tipEl.className = 'app-tooltip';
            tipEl.setAttribute('role', 'tooltip');
            document.body.appendChild(tipEl);
        }

        let activeTarget = null;

        function positionTooltip(target) {
            const rect = target.getBoundingClientRect();
            const tipRect = tipEl.getBoundingClientRect();
            const gap = 8;
            const preferred = target.getAttribute('data-placement') || 'top';

            let top;
            if (preferred === 'bottom') {
                top = rect.bottom + gap;
                if (top + tipRect.height > window.innerHeight - 8) {
                    top = rect.top - tipRect.height - gap;
                }
            } else {
                top = rect.top - tipRect.height - gap;
                if (top < 8) {
                    top = rect.bottom + gap;
                }
            }

            let left = rect.left + rect.width / 2 - tipRect.width / 2;
            left = Math.max(8, Math.min(left, window.innerWidth - tipRect.width - 8));
            top = Math.max(8, Math.min(top, window.innerHeight - tipRect.height - 8));

            tipEl.style.left = `${Math.round(left)}px`;
            tipEl.style.top = `${Math.round(top)}px`;
        }

        function showTip(target) {
            const text = target.getAttribute('data-tooltip');
            if (!text) return;
            activeTarget = target;
            tipEl.textContent = text;
            tipEl.classList.add('visible');
            positionTooltip(target);
        }

        function hideTip() {
            activeTarget = null;
            tipEl.classList.remove('visible');
        }

        document.addEventListener('pointerover', (e) => {
            const target = e.target.closest('[data-tooltip]');
            if (target) showTip(target);
        });

        document.addEventListener('pointerout', (e) => {
            if (!activeTarget) return;
            const related = e.relatedTarget;
            if (!related || !activeTarget.contains(related)) {
                const next = related && related.closest ? related.closest('[data-tooltip]') : null;
                if (next) showTip(next);
                else hideTip();
            }
        });

        document.addEventListener('focusin', (e) => {
            const target = e.target.closest('[data-tooltip]');
            if (target) showTip(target);
        });

        document.addEventListener('focusout', () => hideTip());
        window.addEventListener('scroll', () => {
            if (activeTarget) positionTooltip(activeTarget);
        }, true);
        window.addEventListener('resize', () => {
            if (activeTarget) positionTooltip(activeTarget);
        });
    }

    // --- Inicialización DOM ---
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            initCustomTooltips();

            initPWA();
            applyTheme(state.theme);
            applyBrandingToHeader();
            renderPrinterSelector();
            renderPresetButtons();
            applyUserDefaultsToForm({ keepPieceData: false });
            renderCart();
            displaySavedCalculations();
            updateLivePreview();

            // Pestañas de columna derecha (Resumen · Pedido · Historial)
            document.querySelectorAll('#right-panel-tabs .studio-tab').forEach((btn) => {
                btn.addEventListener('click', () => switchRightTab(btn.dataset.tab));
            });

            // Controles interactivos del visor 3D en el popup del G-code
            const canvas3d = document.getElementById('preview-modal-canvas');
            if (canvas3d) {
                let dragging = false;
                let lastX = 0;
                let lastY = 0;
                let rafPending = false;

                const scheduleDraw = () => {
                    if (rafPending) return;
                    rafPending = true;
                    requestAnimationFrame(() => {
                        rafPending = false;
                        redrawPreview3DCanvas();
                    });
                };

                canvas3d.addEventListener('pointerdown', (e) => {
                    dragging = true;
                    lastX = e.clientX;
                    lastY = e.clientY;
                    canvas3d.setPointerCapture(e.pointerId);
                });
                canvas3d.addEventListener('pointermove', (e) => {
                    if (!dragging) return;
                    const dx = e.clientX - lastX;
                    const dy = e.clientY - lastY;
                    lastX = e.clientX;
                    lastY = e.clientY;
                    state.preview3d.yaw += dx * 0.01;
                    state.preview3d.pitch = Math.max(-1.4, Math.min(1.4, state.preview3d.pitch + dy * 0.01));
                    scheduleDraw();
                });
                const endDrag = () => { dragging = false; };
                canvas3d.addEventListener('pointerup', endDrag);
                canvas3d.addEventListener('pointercancel', endDrag);
                canvas3d.addEventListener('wheel', (e) => {
                    e.preventDefault();
                    const factor = e.deltaY < 0 ? 1.12 : 0.89;
                    state.preview3d.zoom = Math.max(0.4, Math.min(3.5, state.preview3d.zoom * factor));
                    scheduleDraw();
                }, { passive: false });

                document.getElementById('btn-3d-zoom-in')?.addEventListener('click', () => {
                    state.preview3d.zoom = Math.min(3.5, state.preview3d.zoom * 1.2);
                    scheduleDraw();
                });
                document.getElementById('btn-3d-zoom-out')?.addEventListener('click', () => {
                    state.preview3d.zoom = Math.max(0.4, state.preview3d.zoom * 0.83);
                    scheduleDraw();
                });
                document.getElementById('btn-3d-reset')?.addEventListener('click', () => {
                    state.preview3d.yaw = Math.PI / 4;
                    state.preview3d.pitch = 0.55;
                    state.preview3d.zoom = 1;
                    scheduleDraw();
                });
            }

            // Selector de moneda y tema
            document.getElementById('currency-selector')?.addEventListener('change', (e) => setCurrency(e.target.value));
            document.getElementById('theme-switcher')?.addEventListener('change', (e) => {
                applyTheme(e.target.checked ? 'light' : 'dark');
            });

            // Perfil de impresora
            document.getElementById('printer-profile')?.addEventListener('change', (e) => {
                applyPrinterProfile(e.target.value, false);
            });

            // Multi-filamento / AMS
            document.getElementById('multifilament-toggle')?.addEventListener('change', syncMultiFilamentVisibility);
            document.getElementById('btn-add-filament-row')?.addEventListener('click', () => {
                const palette = ['#3b82f6', '#ef4444', '#10b981', '#f59e0b', '#a855f7', '#ec4899'];
                const nextColor = palette[state.multiFilaments.length % palette.length];
                state.multiFilaments.push({
                    id: String(state.multiFilaments.length + 1),
                    type: 'PLA',
                    color: nextColor,
                    weightG: 0,
                    costPerKg: guessPresetCostForType('PLA')
                });
                renderMultiFilamentRows();
                updateLivePreview();
            });

            // Cantidad y MercadoLibre
            const qtyToggle = document.getElementById('quantity-toggle');
            const qtyGroup = document.getElementById('quantity-input-group');
            if (qtyToggle && qtyGroup) {
                const syncQty = () => {
                    qtyGroup.style.display = qtyToggle.checked ? 'block' : 'none';
                    updateLivePreview();
                };
                syncQty();
                qtyToggle.addEventListener('change', syncQty);
            }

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

            // Cálculo en vivo en todos los inputs
            document.querySelectorAll('#cost-calculator input').forEach((input) => {
                input.addEventListener('input', () => {
                    input.classList.remove('is-invalid');
                    updateLivePreview();
                });
            });

            // Simulador Precio Objetivo (por unidad o toda la placa + presupuestar directo)
            document.getElementById('target-price-input')?.addEventListener('input', updateTargetPriceSimulator);
            document.getElementById('btn-apply-target-margin')?.addEventListener('click', applyTargetPriceMargin);
            document.querySelectorAll('#target-scope-toggle button').forEach((btn) => {
                btn.addEventListener('click', () => {
                    state.targetPriceScope = btn.dataset.scope === 'plate' ? 'plate' : 'unit';
                    if (state.fixedTargetPrice) {
                        state.fixedTargetPrice.scope = state.targetPriceScope;
                        updateLivePreview();
                    } else {
                        updateTargetPriceSimulator();
                    }
                });
            });

            document.getElementById('btn-target-pdf')?.addEventListener('click', () => {
                const override = getTargetQuoteOverride();
                if (override) exportClientPDF(override);
            });
            document.getElementById('btn-target-copy')?.addEventListener('click', () => {
                const override = getTargetQuoteOverride();
                if (override) copyTextToClipboard(buildClientSummaryText(override), 'Presupuesto con precio objetivo copiado');
            });
            document.getElementById('btn-target-wa')?.addEventListener('click', () => {
                const override = getTargetQuoteOverride();
                if (override) openWhatsAppWithText(buildClientSummaryText(override));
            });
            document.getElementById('btn-target-cart')?.addEventListener('click', () => {
                const override = getTargetQuoteOverride();
                if (override) addResultToCart(override.res, override.inputs);
            });

            // Exportación pieza actual
            document.getElementById('btn-export-pdf')?.addEventListener('click', () => exportClientPDF());
            document.getElementById('btn-copy-summary')?.addEventListener('click', () =>
                copyTextToClipboard(buildClientSummaryText(), 'Resumen copiado al portapapeles')
            );
            document.getElementById('btn-share-whatsapp')?.addEventListener('click', () =>
                openWhatsAppWithText(buildClientSummaryText())
            );

            // Carrito multipieza
            document.getElementById('btn-add-to-cart')?.addEventListener('click', addCurrentToCart);
            document.getElementById('btn-clear-cart')?.addEventListener('click', () => {
                state.cart = [];
                saveCartSafe();
                renderCart();
                showNotification('Pedido multipieza vaciado', 'info');
            });
            document.getElementById('btn-export-cart-pdf')?.addEventListener('click', exportCartPDF);
            document.getElementById('btn-copy-cart')?.addEventListener('click', () =>
                copyTextToClipboard(buildCartSummaryText(), 'Resumen del pedido copiado al portapapeles')
            );
            document.getElementById('btn-whatsapp-cart')?.addEventListener('click', () =>
                openWhatsAppWithText(buildCartSummaryText())
            );

            // Historial búsqueda y limpieza
            document.getElementById('history-search')?.addEventListener('input', displaySavedCalculations);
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

            // Cierre general de modales (X, fondo y Escape)
            document.querySelectorAll('.custom-modal-backdrop').forEach((backdrop) => {
                backdrop.addEventListener('click', (e) => {
                    if (e.target === backdrop) closeAllModals();
                });
            });
            document.querySelectorAll('.custom-modal-close').forEach((btn) => {
                btn.addEventListener('click', closeAllModals);
            });
            document.addEventListener('keydown', (e) => {
                if (e.key === 'Escape') closeAllModals();
            });

            // Modal Presets
            document.getElementById('edit-presets-btn')?.addEventListener('click', () => {
                state.draftPresets = state.presets.map((p) => ({ ...p }));
                renderPresetsEditorRows();
                openModal('presets-modal');
            });
            document.getElementById('btn-cancel-presets')?.addEventListener('click', closeAllModals);
            document.getElementById('btn-reset-presets')?.addEventListener('click', () => {
                state.draftPresets = DEFAULT_PRESETS.map((p) => ({ ...p }));
                renderPresetsEditorRows();
            });
            document.getElementById('btn-add-preset')?.addEventListener('click', () => {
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
                    errorMargin: Math.max(0, parseFloat(errEl.value) || 5)
                });
                nameEl.value = costEl.value = wattsEl.value = errEl.value = '';
                renderPresetsEditorRows();
            });
            document.getElementById('btn-save-presets')?.addEventListener('click', () => {
                syncDraftPresetsFromDOM();
                state.presets = state.draftPresets.map((p) => ({ ...p }));
                safeStorageSet('materialPresets', JSON.stringify(state.presets));
                renderPresetButtons();
                closeAllModals();
                showNotification('Presets guardados correctamente', 'success');
            });

            // Modal Impresoras
            document.getElementById('edit-printers-btn')?.addEventListener('click', () => {
                state.draftPrinters = state.printers.map((p) => ({ ...p }));
                const searchEl = document.getElementById('printers-modal-search');
                if (searchEl) searchEl.value = '';
                renderPrintersEditorRows();
                openModal('printers-modal');
            });
            document.getElementById('printers-modal-search')?.addEventListener('input', renderPrintersEditorRows);
            document.getElementById('btn-cancel-printers')?.addEventListener('click', closeAllModals);
            document.getElementById('btn-reset-printers')?.addEventListener('click', () => {
                state.draftPrinters = DEFAULT_PRINTERS.map((p) => ({ ...p }));
                renderPrintersEditorRows();
            });
            document.getElementById('btn-add-printer')?.addEventListener('click', () => {
                syncDraftPrintersFromDOM();
                const nameEl = document.getElementById('new-printer-name');
                const wattsEl = document.getElementById('new-printer-watts');
                const priceEl = document.getElementById('new-printer-price');
                const hoursEl = document.getElementById('new-printer-hours');
                const name = nameEl.value.trim();
                if (!name) {
                    showNotification('Ingresá un nombre para la impresora', 'warning');
                    nameEl.focus();
                    return;
                }
                state.draftPrinters.push({
                    id: `printer-${Date.now()}`,
                    name,
                    watts: Math.max(0, parseFloat(wattsEl.value) || 120),
                    price: Math.max(0, parseFloat(priceEl.value) || 750000),
                    lifespanHours: Math.max(1, parseFloat(hoursEl.value) || 3500),
                    notes: 'Perfil personalizado'
                });
                nameEl.value = wattsEl.value = priceEl.value = hoursEl.value = '';
                renderPrintersEditorRows();
            });
            document.getElementById('btn-save-printers')?.addEventListener('click', () => {
                syncDraftPrintersFromDOM();
                state.printers = state.draftPrinters.map((p) => ({ ...p }));
                safeStorageSet('printerProfiles', JSON.stringify(state.printers));
                renderPrinterSelector();
                applyPrinterProfile(state.selectedPrinterId, true);
                closeAllModals();
                showNotification('Perfiles de impresoras guardados', 'success');
            });

            // Modal Branding ("Mi Marca")
            const syncBrandColorSwatches = (colorHex) => {
                const input = document.getElementById('brand-color-input');
                if (input) input.value = colorHex;
                document.querySelectorAll('.brand-swatch').forEach((btn) => {
                    btn.classList.toggle('active', (btn.dataset.color || '').toLowerCase() === colorHex.toLowerCase());
                });
            };

            document.querySelectorAll('.brand-swatch').forEach((btn) => {
                btn.addEventListener('click', () => syncBrandColorSwatches(btn.dataset.color));
            });
            document.getElementById('brand-color-input')?.addEventListener('input', (e) => {
                syncBrandColorSwatches(e.target.value);
            });

            const syncBrandLogoPreview = () => {
                const wrap = document.getElementById('brand-logo-preview-wrap');
                const img = document.getElementById('brand-logo-preview');
                const rmBtn = document.getElementById('btn-remove-brand-logo');
                if (state.draftBrandLogo) {
                    img.src = state.draftBrandLogo;
                    wrap.style.display = 'flex';
                    rmBtn.style.display = 'inline-block';
                } else {
                    wrap.style.display = 'none';
                    rmBtn.style.display = 'none';
                }
            };

            document.getElementById('open-branding-btn')?.addEventListener('click', () => {
                document.getElementById('brand-name-input').value = state.branding.name || '';
                document.getElementById('brand-contact-input').value = state.branding.contact || '';
                document.getElementById('brand-social-input').value = state.branding.social || '';
                document.getElementById('brand-deposit-input').value = state.branding.deposit || '';
                document.getElementById('brand-validity-input').value = state.branding.validityDays || 7;
                document.getElementById('brand-notes-input').value = state.branding.notes || '';
                syncBrandColorSwatches(state.branding.accentColor || '#3b82f6');
                state.draftBrandLogo = state.branding.logoDataUrl || '';
                syncBrandLogoPreview();
                openModal('branding-modal');
            });
            document.getElementById('btn-cancel-branding')?.addEventListener('click', closeAllModals);
            document.getElementById('brand-logo-input')?.addEventListener('change', async (e) => {
                const file = e.target.files[0];
                if (!file) return;
                try {
                    state.draftBrandLogo = await resizeImageFileToDataUrl(file, 180);
                    syncBrandLogoPreview();
                } catch (err) {
                    showNotification(err.message, 'danger');
                }
                e.target.value = '';
            });
            document.getElementById('btn-remove-brand-logo')?.addEventListener('click', () => {
                state.draftBrandLogo = '';
                syncBrandLogoPreview();
            });
            document.getElementById('btn-save-branding')?.addEventListener('click', () => {
                state.branding = {
                    name: document.getElementById('brand-name-input').value.trim(),
                    contact: document.getElementById('brand-contact-input').value.trim(),
                    social: document.getElementById('brand-social-input').value.trim(),
                    deposit: document.getElementById('brand-deposit-input').value.trim(),
                    validityDays: Math.max(1, parseInt(document.getElementById('brand-validity-input').value, 10) || 7),
                    notes: document.getElementById('brand-notes-input').value.trim(),
                    accentColor: document.getElementById('brand-color-input').value || '#3b82f6',
                    logoDataUrl: state.draftBrandLogo
                };
                safeStorageSet('businessBranding', JSON.stringify(state.branding));
                applyBrandingToHeader();
                closeAllModals();
                showNotification('Datos y color de tu marca guardados', 'success');
            });

            // Modal Configuración de Valores por Defecto
            document.getElementById('open-settings-btn')?.addEventListener('click', openSettingsModal);
            document.getElementById('btn-cancel-settings')?.addEventListener('click', closeAllModals);
            document.getElementById('btn-reset-settings-factory')?.addEventListener('click', () => {
                fillSettingsModalFields(DEFAULT_USER_SETTINGS);
                showNotification('Valores de fábrica cargados (tocá Guardar para aplicar)', 'info');
            });
            document.getElementById('btn-save-settings')?.addEventListener('click', () => {
                const mlComm = parseNonNegativeNumber(document.getElementById('def-ml-commission').value, 13);
                const disc = parseNonNegativeNumber(document.getElementById('def-discount-percent').value, 0);
                if (!Number.isFinite(mlComm) || mlComm >= 100) {
                    showNotification('La comisión de MercadoLibre debe estar entre 0% y 99.9%', 'danger');
                    return;
                }
                if (!Number.isFinite(disc) || disc >= 100) {
                    showNotification('El descuento por defecto debe estar entre 0% y 99%', 'danger');
                    return;
                }

                state.userSettings = {
                    printerId: document.getElementById('def-printer-id').value || 'default-avg',
                    currency: document.getElementById('def-currency').value || 'ARS',
                    materialCost: Math.max(0, parseFloat(document.getElementById('def-material-cost').value) || 0),
                    electricityCost: Math.max(0, parseFloat(document.getElementById('def-electricity-cost').value) || 0),
                    consumablesCost: Math.max(0, parseFloat(document.getElementById('def-consumables-cost').value) || 0),
                    laborCost: Math.max(0, parseFloat(document.getElementById('def-labor-cost').value) || 0),
                    errorMargin: Math.max(0, parseFloat(document.getElementById('def-error-margin').value) || 0),
                    profitMargin: Math.max(0, parseFloat(document.getElementById('def-profit-margin').value) || 0),
                    discountPercent: disc,
                    roundingMode: document.getElementById('def-rounding-mode').value || 'auto',
                    includeMercadoLibre: document.getElementById('def-ml-enabled').checked,
                    mlCommission: mlComm,
                    shippingCost: Math.max(0, parseFloat(document.getElementById('def-shipping-cost').value) || 0)
                };

                safeStorageSet('userDefaultSettings', JSON.stringify(state.userSettings));
                applyUserDefaultsToForm({ keepPieceData: true });
                renderPrinterSelector();
                renderCart();
                closeAllModals();
                showNotification('Valores por defecto guardados y aplicados', 'success');
            });

            // Botón "Nuevo" (restablecer formulario a los valores por defecto del usuario)
            document.getElementById('btn-reset-form-defaults')?.addEventListener('click', () => {
                applyUserDefaultsToForm({ keepPieceData: false });
                showNotification('Formulario restablecido a tus valores por defecto', 'info');
            });

            // Modal Backup JSON & PWA
            document.getElementById('open-backup-btn')?.addEventListener('click', () => openModal('backup-modal'));
            document.getElementById('btn-close-backup-footer')?.addEventListener('click', closeAllModals);
            document.getElementById('btn-export-json')?.addEventListener('click', exportBackupJSON);
            document.getElementById('import-json-input')?.addEventListener('change', async (e) => {
                const file = e.target.files[0];
                if (file) await importBackupJSON(file);
                e.target.value = '';
            });
            document.getElementById('btn-install-pwa')?.addEventListener('click', async () => {
                if (!state.deferredInstallPrompt) return;
                state.deferredInstallPrompt.prompt();
                await state.deferredInstallPrompt.userChoice;
                state.deferredInstallPrompt = null;
                document.getElementById('btn-install-pwa').style.display = 'none';
            });

            // Drag & drop / selección G-code & .gcode.3mf
            const dropZone = document.getElementById('gcode-drop-zone');
            const fileInput = document.getElementById('gcode-input');
            const dropContent = document.getElementById('drop-content');
            const loadingIndicator = document.getElementById('loading-indicator');

            async function handleSelectedFile(file) {
                if (!file) return;
                if (!isSupportedGcodeFile(file.name)) {
                    showNotification('El archivo debe ser .gcode, .gcode.3mf, .gco o .g', 'danger');
                    return;
                }
                dropContent.style.display = 'none';
                loadingIndicator.style.display = 'block';
                try {
                    await processGcodeFile(file);
                } catch (error) {
                    console.error('Error procesando archivo:', error);
                    showNotification('Error procesando el archivo: ' + error.message, 'danger');
                } finally {
                    loadingIndicator.style.display = 'none';
                    dropContent.style.display = 'block';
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
                    if (e.target.closest('label[for="gcode-input"]') || e.target === fileInput) return;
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
                    if (e.clientX <= rect.left || e.clientX >= rect.right || e.clientY <= rect.top || e.clientY >= rect.bottom) {
                        dropZone.classList.remove('drag-active');
                    }
                });
                dropZone.addEventListener('drop', async (e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    dropZone.classList.remove('drag-active');
                    await handleSelectedFile(e.dataTransfer.files[0]);
                });
                fileInput.addEventListener('change', async (e) => {
                    await handleSelectedFile(e.target.files[0]);
                });
            }
        });
    }

    const CalculatorCore = {
        calculateCosts,
        simulateTargetPrice,
        buildTargetPriceResult,
        matchPrinterProfile,
        getPrinterDepreciationPerHour,
        parseTimeInput,
        formatSecondsToHMS,
        parseNonNegativeNumber,
        isSupportedGcodeFile,
        formatMoney,
        CURRENCIES,
        DEFAULT_PRESETS,
        DEFAULT_PRINTERS,
        DEFAULT_USER_SETTINGS
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = CalculatorCore;
    } else {
        global.CalculatorCore = CalculatorCore;
        global.calculate = calculate;
        global.loadPreset = loadPreset;
    }
})(typeof window !== 'undefined' ? window : globalThis);
