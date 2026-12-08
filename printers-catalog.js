(function (global) {
    'use strict';

    // Catálogo de impresoras 3D FDM con consumos promedio reales en impresión PLA,
    // precios de referencia en ARS y amortización estandarizada a 3.500 horas.
    const PRINTER_CATALOG_VERSION = 2;

    const DEFAULT_PRINTERS = [
        // General
        {
            id: 'default-avg',
            brand: 'General',
            name: 'Perfil Promedio (Genérica / Otra)',
            watts: 120,
            price: 750000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · Promedio FDM estándar'
        },

        // Bambu Lab
        {
            id: 'bambu-a1-mini',
            brand: 'Bambu Lab',
            name: 'Bambu Lab A1 mini',
            aliases: ['a1 mini', 'bambu a1 mini', 'n1'],
            watts: 75,
            price: 550000,
            lifespanHours: 3500,
            notes: '180×180×180 mm · ~75W prom. PLA (sola; ~980k con AMS Lite)'
        },
        {
            id: 'bambu-a1',
            brand: 'Bambu Lab',
            name: 'Bambu Lab A1',
            aliases: ['bambu a1', 'n2s'],
            watts: 95,
            price: 920000,
            lifespanHours: 3500,
            notes: '256×256×256 mm · ~95W prom. PLA (sola; ~1.38M con AMS Lite)'
        },
        {
            id: 'bambu-p1p',
            brand: 'Bambu Lab',
            name: 'Bambu Lab P1P',
            aliases: ['bambu p1p', 'p1p', 'c11'],
            watts: 105,
            price: 1350000,
            lifespanHours: 3500,
            notes: '256×256×256 mm · CoreXY abierta · ~105W prom. PLA'
        },
        {
            id: 'bambu-p1s',
            brand: 'Bambu Lab',
            name: 'Bambu Lab P1S',
            aliases: ['bambu p1s', 'p1s', 'c12'],
            watts: 110,
            price: 1550000,
            lifespanHours: 3500,
            notes: '256×256×256 mm · CoreXY cerrada · ~110W prom. PLA'
        },
        {
            id: 'bambu-x1c',
            brand: 'Bambu Lab',
            name: 'Bambu Lab X1 Carbon',
            aliases: ['x1c', 'x1 carbon', 'bambu x1c', 'bambu x1 carbon', 'bl p001'],
            watts: 120,
            price: 2500000,
            lifespanHours: 3500,
            notes: '256×256×256 mm · CoreXY cerrada · ~120W prom. PLA'
        },
        {
            id: 'bambu-h2d',
            brand: 'Bambu Lab',
            name: 'Bambu Lab H2D',
            aliases: ['h2d', 'bambu h2d', 'o1d'],
            watts: 200,
            price: 4200000,
            lifespanHours: 3500,
            notes: '350×320×325 mm · Doble extrusor · ~200W prom. PLA'
        },

        // Anycubic
        {
            id: 'anycubic-kobra-2-neo',
            brand: 'Anycubic',
            name: 'Anycubic Kobra 2 Neo',
            aliases: ['kobra 2 neo'],
            watts: 115,
            price: 450000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · ~115W prom. PLA'
        },
        {
            id: 'anycubic-kobra-2-pro',
            brand: 'Anycubic',
            name: 'Anycubic Kobra 2 Pro',
            aliases: ['kobra 2 pro'],
            watts: 120,
            price: 620000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · Alta velocidad · ~120W prom. PLA'
        },
        {
            id: 'anycubic-kobra-2-max',
            brand: 'Anycubic',
            name: 'Anycubic Kobra 2 Max',
            aliases: ['kobra 2 max'],
            watts: 180,
            price: 1050000,
            lifespanHours: 3500,
            notes: '420×420×500 mm · Gran formato · ~180W prom. PLA'
        },
        {
            id: 'anycubic-kobra-3',
            brand: 'Anycubic',
            name: 'Anycubic Kobra 3',
            aliases: ['kobra 3', 'kobra 3 v2'],
            watts: 125,
            price: 1050000,
            lifespanHours: 3500,
            notes: '250×250×260 mm · ~125W prom. PLA · Alta velocidad / ACE Pro'
        },
        {
            id: 'anycubic-kobra-3-max',
            brand: 'Anycubic',
            name: 'Anycubic Kobra 3 Max',
            aliases: ['kobra 3 max'],
            watts: 190,
            price: 1450000,
            lifespanHours: 3500,
            notes: '420×420×500 mm · Gran formato multicolor · ~190W prom. PLA'
        },
        {
            id: 'anycubic-kobra-s1',
            brand: 'Anycubic',
            name: 'Anycubic Kobra S1',
            aliases: ['kobra s1'],
            watts: 135,
            price: 1300000,
            lifespanHours: 3500,
            notes: '250×250×250 mm · ~135W prom. PLA · CoreXY cerrada / ACE Pro'
        },
        {
            id: 'anycubic-kobra-x',
            brand: 'Anycubic',
            name: 'Anycubic Kobra X',
            aliases: ['kobra x'],
            watts: 105,
            price: 950000,
            lifespanHours: 3500,
            notes: '260×260×260 mm · ~105W prom. PLA · Multicolor ACE Gen 2'
        },

        // Creality
        {
            id: 'creality-ender-3',
            brand: 'Creality',
            name: 'Creality Ender 3',
            aliases: ['ender 3', 'ender 3 pro'],
            watts: 115,
            price: 420000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · Clásica · ~115W prom. PLA'
        },
        {
            id: 'creality-ender-3-v2',
            brand: 'Creality',
            name: 'Creality Ender 3 V2 / Neo',
            aliases: ['ender 3 v2', 'ender 3 v2 neo', 'ender 3 neo'],
            watts: 120,
            price: 480000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · ~120W prom. PLA'
        },
        {
            id: 'creality-ender-3-s1',
            brand: 'Creality',
            name: 'Creality Ender 3 S1 / Pro',
            aliases: ['ender 3 s1', 'ender 3 s1 pro', 'ender 3 s1 plus'],
            watts: 125,
            price: 580000,
            lifespanHours: 3500,
            notes: '220×220×270 mm · Extrusor directo Sprite · ~125W prom. PLA'
        },
        {
            id: 'creality-ender-3-v3-se',
            brand: 'Creality',
            name: 'Creality Ender 3 V3 SE',
            aliases: ['ender 3 v3 se'],
            watts: 115,
            price: 520000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · ~115W prom. PLA'
        },
        {
            id: 'creality-ender-3-v3-ke',
            brand: 'Creality',
            name: 'Creality Ender 3 V3 KE',
            aliases: ['ender 3 v3 ke'],
            watts: 120,
            price: 650000,
            lifespanHours: 3500,
            notes: '220×220×240 mm · Klipper · ~120W prom. PLA'
        },
        {
            id: 'creality-ender-3-v3',
            brand: 'Creality',
            name: 'Creality Ender 3 V3',
            aliases: ['ender 3 v3', 'ender 3 v3 corexz'],
            watts: 120,
            price: 780000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · CoreXZ · ~120W prom. PLA'
        },
        {
            id: 'creality-ender-3-v3-plus',
            brand: 'Creality',
            name: 'Creality Ender 3 V3 Plus',
            aliases: ['ender 3 v3 plus'],
            watts: 150,
            price: 950000,
            lifespanHours: 3500,
            notes: '300×300×330 mm · CoreXZ gran formato · ~150W prom. PLA'
        },
        {
            id: 'creality-hi',
            brand: 'Creality',
            name: 'Creality Hi',
            aliases: ['creality hi', 'creality hi combo'],
            watts: 160,
            price: 920000,
            lifespanHours: 3500,
            notes: '260×260×300 mm · Multicolor CFS · ~160W prom. PLA'
        },
        {
            id: 'creality-k1',
            brand: 'Creality',
            name: 'Creality K1',
            aliases: ['creality k1', 'k1 se'],
            watts: 155,
            price: 1050000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · CoreXY cerrada · ~155W prom. PLA'
        },
        {
            id: 'creality-k1c',
            brand: 'Creality',
            name: 'Creality K1C',
            aliases: ['creality k1c', 'k1c'],
            watts: 140,
            price: 1250000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · CoreXY CF · ~140W prom. PLA'
        },
        {
            id: 'creality-k1-max',
            brand: 'Creality',
            name: 'Creality K1 Max',
            aliases: ['creality k1 max', 'k1 max'],
            watts: 180,
            price: 1750000,
            lifespanHours: 3500,
            notes: '300×300×300 mm · CoreXY gran formato · ~180W prom. PLA'
        },
        {
            id: 'creality-k2-plus',
            brand: 'Creality',
            name: 'Creality K2 Plus',
            aliases: ['creality k2 plus', 'k2 plus'],
            watts: 210,
            price: 2950000,
            lifespanHours: 3500,
            notes: '350×350×350 mm · CoreXY multicolor CFS · ~210W prom. PLA'
        },

        // Elegoo
        {
            id: 'elegoo-neptune-4',
            brand: 'Elegoo',
            name: 'Elegoo Neptune 4',
            aliases: ['neptune 4'],
            watts: 150,
            price: 580000,
            lifespanHours: 3500,
            notes: '225×225×265 mm · Klipper · ~150W prom. PLA'
        },
        {
            id: 'elegoo-neptune-4-pro',
            brand: 'Elegoo',
            name: 'Elegoo Neptune 4 Pro',
            aliases: ['neptune 4 pro'],
            watts: 160,
            price: 680000,
            lifespanHours: 3500,
            notes: '225×225×265 mm · Cama dual · ~160W prom. PLA'
        },
        {
            id: 'elegoo-neptune-4-plus',
            brand: 'Elegoo',
            name: 'Elegoo Neptune 4 Plus',
            aliases: ['neptune 4 plus'],
            watts: 180,
            price: 890000,
            lifespanHours: 3500,
            notes: '320×320×385 mm · Gran formato · ~180W prom. PLA'
        },
        {
            id: 'elegoo-neptune-4-max',
            brand: 'Elegoo',
            name: 'Elegoo Neptune 4 Max',
            aliases: ['neptune 4 max'],
            watts: 210,
            price: 1150000,
            lifespanHours: 3500,
            notes: '420×420×480 mm · Extra grande · ~210W prom. PLA'
        },
        {
            id: 'elegoo-centauri-carbon',
            brand: 'Elegoo',
            name: 'Elegoo Centauri Carbon',
            aliases: ['centauri carbon', 'elegoo centauri'],
            watts: 140,
            price: 880000,
            lifespanHours: 3500,
            notes: '256×256×256 mm · CoreXY cerrada · ~140W prom. PLA'
        },

        // Flashforge
        {
            id: 'flashforge-ad5m',
            brand: 'Flashforge',
            name: 'Flashforge Adventurer 5M',
            aliases: ['adventurer 5m', 'ad5m'],
            watts: 145,
            price: 720000,
            lifespanHours: 3500,
            notes: '220×220×220 mm · CoreXY · ~145W prom. PLA'
        },
        {
            id: 'flashforge-ad5m-pro',
            brand: 'Flashforge',
            name: 'Flashforge Adventurer 5M Pro',
            aliases: ['adventurer 5m pro', 'ad5m pro'],
            watts: 150,
            price: 870000,
            lifespanHours: 3500,
            notes: '220×220×220 mm · CoreXY cerrada · ~150W prom. PLA'
        },
        {
            id: 'flashforge-ad5x',
            brand: 'Flashforge',
            name: 'Flashforge AD5X',
            aliases: ['ad5x', 'adventurer 5x'],
            watts: 130,
            price: 890000,
            lifespanHours: 3500,
            notes: '220×220×220 mm · ~130W prom. PLA · CoreXY multicolor IFS'
        },

        // Prusa
        {
            id: 'prusa-mini',
            brand: 'Prusa',
            name: 'Prusa MINI+',
            aliases: ['prusa mini', 'mini plus', 'original prusa mini'],
            watts: 70,
            price: 1050000,
            lifespanHours: 3500,
            notes: '180×180×180 mm · Compacta · ~70W prom. PLA'
        },
        {
            id: 'prusa-mk3s',
            brand: 'Prusa',
            name: 'Prusa MK3S+',
            aliases: ['mk3s', 'mk3s plus', 'i3 mk3s', 'original prusa i3 mk3s'],
            watts: 85,
            price: 1450000,
            lifespanHours: 3500,
            notes: '250×210×210 mm · ~85W prom. PLA'
        },
        {
            id: 'prusa-mk4',
            brand: 'Prusa',
            name: 'Prusa MK4 / MK4S',
            aliases: ['mk4', 'mk4s', 'prusa mk4', 'prusa mk4s', 'original prusa mk4'],
            watts: 85,
            price: 1950000,
            lifespanHours: 3500,
            notes: '250×210×220 mm · ~85W prom. PLA'
        },
        {
            id: 'prusa-core-one',
            brand: 'Prusa',
            name: 'Prusa CORE One',
            aliases: ['core one', 'prusa core one'],
            watts: 115,
            price: 2450000,
            lifespanHours: 3500,
            notes: '250×220×270 mm · CoreXY cerrada · ~115W prom. PLA'
        },
        {
            id: 'prusa-xl',
            brand: 'Prusa',
            name: 'Prusa XL',
            aliases: ['prusa xl', 'original prusa xl'],
            watts: 200,
            price: 4500000,
            lifespanHours: 3500,
            notes: '360×360×360 mm · Toolchanger gran formato · ~200W prom. PLA'
        },

        // Artillery
        {
            id: 'artillery-genius-pro',
            brand: 'Artillery',
            name: 'Artillery Genius Pro',
            aliases: ['genius pro', 'artillery genius'],
            watts: 125,
            price: 520000,
            lifespanHours: 3500,
            notes: '220×220×250 mm · ~125W prom. PLA'
        },
        {
            id: 'artillery-sidewinder-x2',
            brand: 'Artillery',
            name: 'Artillery Sidewinder X2',
            aliases: ['sidewinder x2', 'sw x2'],
            watts: 155,
            price: 720000,
            lifespanHours: 3500,
            notes: '300×300×400 mm · ~155W prom. PLA'
        },
        {
            id: 'artillery-sidewinder-x3-pro',
            brand: 'Artillery',
            name: 'Artillery Sidewinder X3 Pro',
            aliases: ['sidewinder x3', 'sidewinder x3 pro', 'sidewinder x3 plus'],
            watts: 140,
            price: 650000,
            lifespanHours: 3500,
            notes: '240×240×260 mm · ~140W prom. PLA'
        },
        {
            id: 'artillery-sidewinder-x4',
            brand: 'Artillery',
            name: 'Artillery Sidewinder X4 Pro / Plus',
            aliases: ['sidewinder x4', 'sidewinder x4 pro', 'sidewinder x4 plus'],
            watts: 150,
            price: 780000,
            lifespanHours: 3500,
            notes: '240×240×260 / 300×300×400 mm · Klipper · ~150W prom. PLA'
        },

        // QIDI & Sovol
        {
            id: 'qidi-q1-pro',
            brand: 'QIDI / Sovol',
            name: 'QIDI Q1 Pro',
            aliases: ['q1 pro', 'qidi q1'],
            watts: 170,
            price: 1250000,
            lifespanHours: 3500,
            notes: '245×245×240 mm · CoreXY cámara calefaccionada · ~170W prom. PLA'
        },
        {
            id: 'qidi-plus-4',
            brand: 'QIDI / Sovol',
            name: 'QIDI Plus 4',
            aliases: ['plus 4', 'qidi plus 4', 'plus4'],
            watts: 210,
            price: 1850000,
            lifespanHours: 3500,
            notes: '305×305×280 mm · CoreXY gran formato · ~210W prom. PLA'
        },
        {
            id: 'sovol-sv06',
            brand: 'QIDI / Sovol',
            name: 'Sovol SV06 / SV06 Plus',
            aliases: ['sv06', 'sv06 plus', 'sv06 ace'],
            watts: 130,
            price: 650000,
            lifespanHours: 3500,
            notes: '220×220×250 / 300×300×340 mm · ~130W prom. PLA'
        },
        {
            id: 'sovol-sv08',
            brand: 'QIDI / Sovol',
            name: 'Sovol SV08',
            aliases: ['sv08', 'sovol sv08'],
            watts: 180,
            price: 1450000,
            lifespanHours: 3500,
            notes: '350×350×345 mm · CoreXY tipo Voron · ~180W prom. PLA'
        },

        // Hellbot (Argentina) & Voron
        {
            id: 'hellbot-magna-se',
            brand: 'Hellbot / Voron',
            name: 'Hellbot Magna SE / SE Pro',
            aliases: ['magna se', 'magna se pro', 'magna se 300'],
            watts: 120,
            price: 520000,
            lifespanHours: 3500,
            notes: '230×230×250 mm · ~120W prom. PLA'
        },
        {
            id: 'hellbot-magna-2',
            brand: 'Hellbot / Voron',
            name: 'Hellbot Magna 2 230',
            aliases: ['magna 2', 'magna 2 230', 'magna 2 300', 'magna 2 500'],
            watts: 125,
            price: 580000,
            lifespanHours: 3500,
            notes: '230×230×250 mm · ~125W prom. PLA'
        },
        {
            id: 'voron-24',
            brand: 'Hellbot / Voron',
            name: 'Voron 2.4 / Trident',
            aliases: ['voron', 'voron 2 4', 'voron 24', 'voron trident', 'voron 0'],
            watts: 200,
            price: 2200000,
            lifespanHours: 3500,
            notes: '300–350 mm · CoreXY DIY · ~200W prom. PLA'
        }
    ];

    const PrintersCatalog = {
        PRINTER_CATALOG_VERSION,
        DEFAULT_PRINTERS
    };

    if (typeof module !== 'undefined' && module.exports) {
        module.exports = PrintersCatalog;
    } else {
        global.PrintersCatalog = PrintersCatalog;
    }
})(typeof window !== 'undefined' ? window : globalThis);
