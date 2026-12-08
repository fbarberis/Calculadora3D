(function (global) {
    'use strict';

    const GCODE_EXTENSIONS = ['.gcode', '.gco', '.g'];

    function loadSavedCalculations() {
        if (typeof localStorage === 'undefined') return [];
        try {
            const parsed = JSON.parse(localStorage.getItem('savedCalculations') || '[]');
            return Array.isArray(parsed) ? parsed : [];
        } catch (_) {
            return [];
        }
    }

    // Estado de la aplicación
    const state = {
        savedCalculations: loadSavedCalculations()
    };

    function escapeHtml(text) {
        return String(text ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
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
            consumablesCost = 0,
            errorMargin = 0,
            profitMargin = 0,
            useQuantity = false,
            pieceQuantity: rawPieceQuantity = 1,
            includeMercadoLibre = false,
            mlCommission = 0,
            shippingCost = 0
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
        if (!Number.isFinite(consumablesCost) || consumablesCost < 0) {
            throw new Error('El costo de insumos no puede ser negativo');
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

        // 3. Fallas (sobre material + electricidad)
        const totalFailureCost = (totalMaterialCost + totalElectricityCost) * (errorMargin / 100);
        const failureCostPerPiece = totalFailureCost / pieceQuantity;

        // 4. Insumos
        const totalConsumablesCost = consumablesCost;
        const consumablesCostPerPiece = totalConsumablesCost / pieceQuantity;

        // 5. Costo total de producción
        const totalCost =
            totalMaterialCost + totalElectricityCost + totalFailureCost + totalConsumablesCost;
        const costPerPiece = totalCost / pieceQuantity;

        // 6. Precio base con margen de ganancia
        const basePrice = totalCost * (1 + profitMargin / 100);

        // 7. MercadoLibre: envío + gross-up de comisión sobre el precio final
        const appliedShippingCost = includeMercadoLibre ? shippingCost : 0;
        const appliedMlCommission = includeMercadoLibre ? mlCommission : 0;

        let rawTotalToCharge = basePrice;
        if (includeMercadoLibre) {
            const subtotalBeforeML = basePrice + appliedShippingCost;
            rawTotalToCharge = subtotalBeforeML / (1 - appliedMlCommission / 100);
        }

        // 8. Redondeo comercial al múltiplo de 10 más cercano menos 1
        const totalToCharge =
            rawTotalToCharge > 0 ? Math.max(0, Math.ceil(rawTotalToCharge / 10) * 10 - 1) : 0;
        const pricePerPiece = totalToCharge / pieceQuantity;

        // Desglose real de comisión ML y ganancia neta después de redondear
        const mlCommissionAmount = includeMercadoLibre
            ? totalToCharge * (appliedMlCommission / 100)
            : 0;
        const netRevenueAfterML = totalToCharge - mlCommissionAmount - appliedShippingCost;
        const netProfit = netRevenueAfterML - totalCost;

        return {
            pieceQuantity,
            totalMaterialCost,
            materialCostPerPiece,
            totalElectricityCost,
            electricityCostPerPiece,
            totalFailureCost,
            failureCostPerPiece,
            totalConsumablesCost,
            consumablesCostPerPiece,
            totalCost,
            costPerPiece,
            basePrice,
            includeMercadoLibre,
            mlCommission: appliedMlCommission,
            mlCommissionAmount,
            shippingCost: appliedShippingCost,
            totalToCharge,
            pricePerPiece,
            netProfit
        };
    }

    // Procesar archivo G-code (soportando cualquier slicer y archivos grandes)
    async function processGcodeFile(file) {
        if (!global.GcodeParser) {
            throw new Error('No se cargó el módulo GcodeParser');
        }

        const gcodeInfo = await global.GcodeParser.readGcodeFileSmart(file);
        populateFormFromGcode(gcodeInfo);
        renderGcodeSummary(gcodeInfo, file.name);

        const weightNote = gcodeInfo.weightEstimated ? ' (peso estimado desde longitud/volumen)' : '';
        showNotification(
            `G-code cargado (${gcodeInfo.slicer})${weightNote}`,
            'success'
        );
        return gcodeInfo;
    }

    function renderGcodeSummary(info, originalFileName) {
        const summaryEl = document.getElementById('gcode-summary');
        if (!summaryEl) return;

        const parts = [];
        parts.push(`<strong>Slicer:</strong> ${escapeHtml(info.slicer)}`);
        if (info.materialType) {
            parts.push(`<strong>Material:</strong> ${escapeHtml(info.materialType)}`);
        }
        if (info.printTime > 0) {
            parts.push(`<strong>Tiempo:</strong> ${escapeHtml(formatSecondsToHMS(info.printTime))}`);
        }
        if (info.filamentWeight > 0) {
            const estBadge = info.weightEstimated ? ' <span class="badge badge-warning">estimado</span>' : '';
            parts.push(`<strong>Filamento:</strong> ${info.filamentWeight.toFixed(2)} g${estBadge}`);
        }
        if (info.pieceCount > 1) {
            parts.push(`<strong>Piezas detectadas:</strong> ${info.pieceCount}`);
        }

        summaryEl.innerHTML = `
            <div class="d-flex justify-content-between align-items-start">
                <div>
                    <div class="mb-1"><i class="fas fa-check-circle text-primary mr-1"></i><strong>${escapeHtml(originalFileName || info.fileName)}</strong></div>
                    <div>${parts.join(' &middot; ')}</div>
                </div>
            </div>
        `;
        summaryEl.style.display = 'block';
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

    function calculate() {
        clearValidationErrors();

        const timeParsed = parseTimeInput(document.getElementById('print-time').value);
        if (!timeParsed) {
            markInvalid('print-time', 'El formato del tiempo debe ser HH:MM:SS (ej: 01:30:00)');
            return;
        }

        const materialWeight = parseNonNegativeNumber(document.getElementById('material-weight').value, 0);
        if (!Number.isFinite(materialWeight) || materialWeight <= 0) {
            markInvalid('material-weight', 'El peso del material debe ser mayor a 0 gramos');
            return;
        }

        const materialCostPerKg = parseNonNegativeNumber(document.getElementById('material-cost').value, NaN);
        if (!Number.isFinite(materialCostPerKg)) {
            markInvalid('material-cost', 'Ingresa un costo de material válido (mayor o igual a 0)');
            return;
        }

        const printerWattage = parseNonNegativeNumber(document.getElementById('printer-wattage').value, 120);
        if (!Number.isFinite(printerWattage)) {
            markInvalid('printer-wattage', 'El consumo en watts debe ser mayor o igual a 0');
            return;
        }

        const electricityRate = parseNonNegativeNumber(document.getElementById('electricity-cost').value, 450);
        if (!Number.isFinite(electricityRate)) {
            markInvalid('electricity-cost', 'El costo de electricidad debe ser mayor o igual a 0');
            return;
        }

        const consumablesCost = parseNonNegativeNumber(document.getElementById('consumables-cost').value, 0);
        if (!Number.isFinite(consumablesCost)) {
            markInvalid('consumables-cost', 'El costo de insumos debe ser mayor o igual a 0');
            return;
        }

        const errorMargin = parseNonNegativeNumber(document.getElementById('error-margin').value, 0);
        if (!Number.isFinite(errorMargin)) {
            markInvalid('error-margin', 'El margen de error debe ser mayor o igual a 0');
            return;
        }

        const profitMargin = parseNonNegativeNumber(document.getElementById('profit-margin').value, 0);
        if (!Number.isFinite(profitMargin)) {
            markInvalid('profit-margin', 'El margen de ganancia debe ser mayor o igual a 0');
            return;
        }

        const useQuantity = document.getElementById('quantity-toggle').checked;
        const pieceQuantity = parseInt(document.getElementById('piece-quantity').value, 10);
        if (useQuantity && (!Number.isFinite(pieceQuantity) || pieceQuantity < 1)) {
            markInvalid('piece-quantity', 'La cantidad de piezas debe ser al menos 1');
            return;
        }

        const includeMercadoLibre = document.getElementById('ml-toggle').checked;
        const mlCommission = parseNonNegativeNumber(document.getElementById('ml-commission').value, 13);
        const shippingCost = parseNonNegativeNumber(document.getElementById('shipping-cost').value, 0);

        if (includeMercadoLibre) {
            if (!Number.isFinite(mlCommission) || mlCommission >= 100) {
                markInvalid('ml-commission', 'La comisión de MercadoLibre debe estar entre 0% y 99.9%');
                return;
            }
            if (!Number.isFinite(shippingCost)) {
                markInvalid('shipping-cost', 'El costo de envío debe ser mayor o igual a 0');
                return;
            }
        }

        const pauloContainer = document.getElementById('paulo-container');
        if (pauloContainer) {
            pauloContainer.classList.add('show');
            setTimeout(() => {
                pauloContainer.classList.remove('show');
            }, 1000);
        }

        const res = calculateCosts({
            hoursDecimal: timeParsed.totalHours,
            materialWeight,
            materialCostPerKg,
            printerWattage,
            electricityRate,
            consumablesCost,
            errorMargin,
            profitMargin,
            useQuantity,
            pieceQuantity: useQuantity ? pieceQuantity : 1,
            includeMercadoLibre,
            mlCommission,
            shippingCost
        });

        const calculationData = {
            name: document.getElementById('budget-name').value.trim() || 'Sin nombre',
            date: new Date().toLocaleDateString(),
            materialCost: res.totalMaterialCost,
            electricityCost: res.totalElectricityCost,
            failureCost: res.totalFailureCost,
            consumablesCost: res.totalConsumablesCost,
            costPerPiece: res.costPerPiece,
            totalCost: res.totalCost,
            totalToCharge: res.totalToCharge,
            netProfit: res.netProfit,
            pieceQuantity: res.pieceQuantity,
            profitMargin,
            mercadolibre: res.includeMercadoLibre,
            mlCommission: res.mlCommission,
            shippingCost: res.shippingCost
        };

        const plural = res.pieceQuantity > 1 ? 'piezas' : 'pieza';

        document.getElementById('results').innerHTML = `
            <div class="alert alert-success mt-3">
                <h4>Resultados del cálculo:</h4>

                ${res.pieceQuantity > 1 ? `
                    <h5>Costos por pieza:</h5>
                    <p>Material: ARS$ ${res.materialCostPerPiece.toFixed(2)}</p>
                    <p>Electricidad: ARS$ ${res.electricityCostPerPiece.toFixed(2)}</p>
                    <p>Fallas: ARS$ ${res.failureCostPerPiece.toFixed(2)}</p>
                    ${res.totalConsumablesCost > 0 ? `<p>Insumos: ARS$ ${res.consumablesCostPerPiece.toFixed(2)}</p>` : ''}
                    <p><strong>Costo total por pieza: ARS$ ${res.costPerPiece.toFixed(2)}</strong></p>
                ` : ''}

                <h5 class="${res.pieceQuantity > 1 ? 'mt-3' : ''}">Costos totales (${res.pieceQuantity} ${plural}):</h5>
                <p>Material: ARS$ ${res.totalMaterialCost.toFixed(2)}</p>
                <p>Electricidad: ARS$ ${res.totalElectricityCost.toFixed(2)}</p>
                <p>Fallas (${errorMargin}%): ARS$ ${res.totalFailureCost.toFixed(2)}</p>
                ${res.totalConsumablesCost > 0 ? `<p>Insumos: ARS$ ${res.totalConsumablesCost.toFixed(2)}</p>` : ''}
                <p><strong>Costo total de producción: ARS$ ${res.totalCost.toFixed(2)}</strong></p>

                <h5 class="mt-3">Precio final:</h5>
                ${res.includeMercadoLibre ? `
                    <p>Precio base sin ML: ARS$ ${res.basePrice.toFixed(2)}</p>
                    ${res.shippingCost > 0 ? `<p>Envío: ARS$ ${res.shippingCost.toFixed(2)}</p>` : ''}
                    <p>Comisión MercadoLibre (${res.mlCommission}% sobre venta): ARS$ ${res.mlCommissionAmount.toFixed(2)}</p>
                ` : ''}
                <p>Precio a cobrar por ${res.pieceQuantity} ${plural}: <strong>ARS$ ${res.totalToCharge.toFixed(2)}</strong></p>
                ${res.pieceQuantity > 1 ? `<p>Precio por pieza: <strong>ARS$ ${res.pricePerPiece.toFixed(2)}</strong></p>` : ''}
                <p class="mb-0">Ganancia neta estimada: <strong>ARS$ ${res.netProfit.toFixed(2)}</strong></p>
            </div>
        `;

        state.savedCalculations.push(calculationData);
        try {
            localStorage.setItem('savedCalculations', JSON.stringify(state.savedCalculations));
        } catch (_) {
            // Ignorar si localStorage no está disponible o está lleno
        }
        displaySavedCalculations();
    }

    function loadPreset(material) {
        const materialPresets = {
            pla: {
                name: 'PLA',
                cost: 19000,
                printerWattage: 120,
                errorMargin: 10
            },
            petg: {
                name: 'PETG',
                cost: 22000,
                printerWattage: 150,
                errorMargin: 15
            },
            abs: {
                name: 'ABS',
                cost: 20000,
                printerWattage: 180,
                errorMargin: 20
            }
        };

        const preset = materialPresets[material];
        if (preset) {
            document.getElementById('material-cost').value = preset.cost;
            document.getElementById('printer-wattage').value = preset.printerWattage;
            document.getElementById('error-margin').value = preset.errorMargin;
            showNotification(`Preset de ${preset.name} cargado`, 'success');
        }
    }

    // Función para mostrar los cálculos guardados
    function displaySavedCalculations() {
        const calculationsList = document.getElementById('calculations-list');
        if (!calculationsList) return;

        if (state.savedCalculations.length === 0) {
            calculationsList.innerHTML = '<p class="text-muted">Todavía no hay cálculos guardados.</p>';
            return;
        }

        let html = '<div class="list-group">';
        state.savedCalculations.slice().reverse().forEach((calc) => {
            const pieceQuantity = calc.pieceQuantity || 1;
            const totalCharge = Number(calc.totalToCharge) || 0;
            const totalCost = Number(calc.totalCost) || 0;
            const totalPerPiece = totalCharge / pieceQuantity;

            html += `
                <div class="list-group-item">
                    <div class="d-flex w-100 justify-content-between">
                        <h5 class="mb-1">${escapeHtml(calc.name || 'Sin nombre')}</h5>
                        <small>${escapeHtml(calc.date || '')}</small>
                    </div>
                    <div class="d-flex w-100 justify-content-between align-items-center">
                        <div>
                            <p class="mb-1">Total General: ARS$ ${totalCharge.toFixed(2)}</p>
                            <p class="mb-1">Total por Pieza: ARS$ ${Number.isFinite(totalPerPiece) ? totalPerPiece.toFixed(2) : '0.00'}</p>
                            ${totalCost > 0 ? `<small>Costo Total: ARS$ ${totalCost.toFixed(2)}</small>` : ''}
                        </div>
                        <div class="text-right">
                            <small class="d-block">Cantidad: ${pieceQuantity}</small>
                            <small class="d-block">Margen: ${escapeHtml(calc.profitMargin ?? 0)}%</small>
                            ${calc.mercadolibre ? '<small class="d-block text-info">Incluye ML</small>' : ''}
                        </div>
                    </div>
                </div>
            `;
        });
        html += '</div>';
        calculationsList.innerHTML = html;
    }

    // Función para mostrar notificaciones flotantes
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

    // Configurar la aplicación cuando el DOM esté listo
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', () => {
            if (typeof $ !== 'undefined') {
                $(function () {
                    $('[data-toggle="tooltip"]').tooltip();
                });
            }

            displaySavedCalculations();

            // Quitar clase is-invalid cuando el usuario edita un campo
            document.querySelectorAll('#cost-calculator input').forEach((input) => {
                input.addEventListener('input', () => input.classList.remove('is-invalid'));
            });

            // Switch de tema
            const themeSwitcher = document.getElementById('theme-switcher');
            if (themeSwitcher) {
                themeSwitcher.addEventListener('change', () => {
                    document.body.classList.toggle('light-mode');
                    document.body.classList.toggle('dark-mode');
                    const label = document.querySelector('label[for="theme-switcher"]');
                    if (label) {
                        label.textContent = document.body.classList.contains('light-mode')
                            ? 'Modo Oscuro'
                            : 'Modo Claro';
                    }
                });
            }

            // Toggle de cantidad (sincronizar estado inicial y cambios)
            const quantityToggle = document.getElementById('quantity-toggle');
            const quantityInputGroup = document.getElementById('quantity-input-group');
            if (quantityToggle && quantityInputGroup) {
                const syncQuantityVisibility = () => {
                    quantityInputGroup.style.display = quantityToggle.checked ? 'block' : 'none';
                };
                syncQuantityVisibility();
                quantityToggle.addEventListener('change', syncQuantityVisibility);
            }

            // Toggle de MercadoLibre (sincronizar estado inicial y cambios)
            const mlToggle = document.getElementById('ml-toggle');
            const mlOptions = document.getElementById('ml-options');
            if (mlToggle && mlOptions) {
                const syncMlVisibility = () => {
                    mlOptions.style.display = mlToggle.checked ? 'block' : 'none';
                };
                syncMlVisibility();
                mlToggle.addEventListener('change', syncMlVisibility);
            }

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
                    showNotification('El archivo debe ser un G-code (.gcode, .gco o .g)', 'danger');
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
                    // Evitar doble disparo si el clic vino del <label> o del propio <input>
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
        isSupportedGcodeFile
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = CalculatorCore;
    } else {
        global.CalculatorCore = CalculatorCore;
        global.calculate = calculate;
        global.loadPreset = loadPreset;
    }
})(typeof window !== 'undefined' ? window : globalThis);
