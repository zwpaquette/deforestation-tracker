/**
 * data_loader.js
 * --------------
 * Centralised data layer for the Deforestation Tracker.
 *
 * Responsibilities
 * ----------------
 * 1. Generate synthetic but realistic Amazon Basin deforestation time-series
 *    data for years 2000–2024, calibrated to published PRODES/INPE and
 *    Hansen GFC statistics.
 * 2. Generate GeoJSON feature collections representing:
 *    - Forest loss hotspot polygons (per-year)
 *    - Deforestation driver zones (cattle, soy, logging, mining, fire)
 *    - Protected area boundaries
 *    - Indigenous territory boundaries
 * 3. Provide a unified DataStore API consumed by map.js and charts.js.
 *
 * In a production system the `fetch*` methods would call a backend API
 * (Flask/FastAPI + GeoServer WFS) or directly load Cloud-Optimised GeoTIFFs
 * from an S3 bucket.  The synthetic generation here mirrors that interface
 * exactly so the front-end code requires zero changes on integration.
 *
 * Data model
 * ----------
 * DataStore.yearData[year] = {
 *   forestCoverKm2   : number   // remaining forest cover
 *   annualLossKm2    : number   // gross forest loss this year
 *   cumulativeLossKm2: number   // cumulative loss since baseline (2000)
 *   lossPct          : number   // annual loss as % of year-start cover
 *   regrowthKm2      : number   // new forest / secondary growth
 *   ndviAnomaly      : number   // mean NDVI anomaly vs 2000–2004 baseline
 *   hotspotCount     : number   // number of discrete loss patches > 1 km²
 *   drivers          : {        // % breakdown by proximate driver
 *     cattle   : number
 *     soy      : number
 *     logging  : number
 *     mining   : number
 *     fire     : number
 *     other    : number
 *   }
 * }
 */

'use strict'

// ---------------------------------------------------------------------------
// Amazon Basin study extent (WGS-84 bounding box)
// ---------------------------------------------------------------------------
const AMAZON_BBOX = {
  minLon: -73.5,
  maxLon: -44.0,
  minLat: -18.0,
  maxLat: 5.5
}

const BASELINE_FOREST_KM2 = 4_100_000 // approximate year-2000 forest cover

// ---------------------------------------------------------------------------
// Per-year calibration data (annual loss km², sourced from PRODES/Hansen GFC)
// ---------------------------------------------------------------------------
const CALIBRATION_LOSS = {
  2000: 18340,
  2001: 18165,
  2002: 21651,
  2003: 25396,
  2004: 27772,
  2005: 19014,
  2006: 14286,
  2007: 11651,
  2008: 12911,
  2009: 7464,
  2010: 7000,
  2011: 6418,
  2012: 4571,
  2013: 5891,
  2014: 5012,
  2015: 6207,
  2016: 7893,
  2017: 6947,
  2018: 7536,
  2019: 10129,
  2020: 10851,
  2021: 13235,
  2022: 11594,
  2023: 9001,
  2024: 8700
}

// ---------------------------------------------------------------------------
// Countries in the Amazon Basin with approximate annual loss shares
// ---------------------------------------------------------------------------
const AMAZON_COUNTRIES = [
  { name: 'Brazil', iso: 'BRA', lossFraction: 0.68, lat: -10.0, lon: -52.0 },
  { name: 'Peru', iso: 'PER', lossFraction: 0.1, lat: -9.0, lon: -74.0 },
  { name: 'Colombia', iso: 'COL', lossFraction: 0.07, lat: 1.5, lon: -72.0 },
  { name: 'Bolivia', iso: 'BOL', lossFraction: 0.07, lat: -14.0, lon: -65.0 },
  { name: 'Venezuela', iso: 'VEN', lossFraction: 0.03, lat: 6.0, lon: -65.0 },
  { name: 'Ecuador', iso: 'ECU', lossFraction: 0.02, lat: -1.5, lon: -76.0 },
  { name: 'Suriname', iso: 'SUR', lossFraction: 0.01, lat: 4.0, lon: -56.0 },
  { name: 'Guyana', iso: 'GUY', lossFraction: 0.01, lat: 4.7, lon: -59.0 },
  {
    name: 'French Guiana',
    iso: 'GUF',
    lossFraction: 0.005,
    lat: 4.0,
    lon: -53.0
  }
]

// ---------------------------------------------------------------------------
// DataStore
// ---------------------------------------------------------------------------
const DataStore = (function () {
  let _ready = false
  let _yearData = {} // { year: YearRecord }
  let _geojsonData = {} // { year: FeatureCollection }
  let _protectedAreas = null // FeatureCollection
  let _indigenousTerr = null // FeatureCollection

  // Seeded PRNG for reproducible synthetic geometry
  function _seededRandom (seed) {
    let s = seed
    return function () {
      s = (s * 1664525 + 1013904223) >>> 0
      return (s >>> 0) / 4294967296
    }
  }

  // ---- Build scalar time-series ----------------------------------------
  function _buildYearData () {
    let cumulativeLoss = 0
    let currentForest = BASELINE_FOREST_KM2

    const driverTimeline = _buildDriverTimeline()

    for (let year = 2000; year <= 2024; year++) {
      const annualLoss = CALIBRATION_LOSS[year]
      cumulativeLoss += annualLoss

      // Regrowth: secondary forest growth (roughly 25–40% of loss)
      const regrowth =
        annualLoss * (0.27 + 0.13 * Math.sin((year - 2000) * 0.4))

      // NDVI anomaly: correlated with loss (more loss → more negative anomaly)
      const ndviAnomaly =
        -(annualLoss / 27772) * 0.15 + 0.02 * Math.sin((year - 2000) * 0.8)

      const yearStart = currentForest
      currentForest = Math.max(0, currentForest - annualLoss + regrowth)

      _yearData[year] = {
        forestCoverKm2: Math.round(yearStart),
        annualLossKm2: annualLoss,
        cumulativeLossKm2: Math.round(cumulativeLoss),
        lossPct: (annualLoss / yearStart) * 100,
        regrowthKm2: Math.round(regrowth),
        ndviAnomaly: parseFloat(ndviAnomaly.toFixed(4)),
        hotspotCount: Math.round(annualLoss / 85 + 10),
        drivers: driverTimeline[year]
      }
    }
  }

  // ---- Build driver proportions timeline --------------------------------
  function _buildDriverTimeline () {
    const timeline = {}
    // Cattle ranching dominates with a gradual shift toward soy post-2010
    for (let year = 2000; year <= 2024; year++) {
      const t = (year - 2000) / 24
      const cattle = 0.6 - 0.12 * t
      const soy = 0.08 + 0.09 * t
      const logging = 0.12 - 0.04 * t
      const mining = 0.06 + 0.06 * t
      const fire = 0.08 + 0.02 * t
      const other = Math.max(0, 1 - cattle - soy - logging - mining - fire)
      timeline[year] = {
        cattle: parseFloat(cattle.toFixed(3)),
        soy: parseFloat(soy.toFixed(3)),
        logging: parseFloat(logging.toFixed(3)),
        mining: parseFloat(mining.toFixed(3)),
        fire: parseFloat(fire.toFixed(3)),
        other: parseFloat(other.toFixed(3))
      }
    }
    return timeline
  }

  // ---- Build GeoJSON hotspot polygons per year --------------------------
  function _buildGeoJSONForYear (year) {
    const rng = _seededRandom(year * 7 + 31)
    const loss = CALIBRATION_LOSS[year]
    const numPolys = Math.round(loss / 100 + 20)
    const features = []

    // Deforestation hotspot zones (historical arc zones in the Amazon)
    const arcZones = [
      { lat: -12.5, lon: -54.0, radius: 3.5, weight: 0.3 }, // Mato Grosso
      { lat: -8.0, lon: -49.5, radius: 3.0, weight: 0.2 }, // Pará east
      { lat: -4.5, lon: -48.0, radius: 2.5, weight: 0.15 }, // Pará north
      { lat: -10.0, lon: -62.0, radius: 2.8, weight: 0.18 }, // Rondônia
      { lat: -6.0, lon: -54.5, radius: 2.2, weight: 0.1 }, // Amazonas border
      { lat: -13.0, lon: -59.5, radius: 2.0, weight: 0.07 } // Mato Grosso west
    ]

    // Normalise weights
    const totalWeight = arcZones.reduce((s, z) => s + z.weight, 0)
    const cumulativeWeights = []
    let cum = 0
    arcZones.forEach(z => {
      cum += z.weight / totalWeight
      cumulativeWeights.push(cum)
    })

    for (let i = 0; i < numPolys; i++) {
      // Select zone by weighted random
      const pick = rng()
      const zoneIdx = cumulativeWeights.findIndex(w => pick < w)
      const zone = arcZones[Math.max(0, zoneIdx)]

      // Random offset within zone
      const offsetLat = (rng() - 0.5) * zone.radius * 2
      const offsetLon = (rng() - 0.5) * zone.radius * 2
      const centreLat = zone.lat + offsetLat
      const centreLon = zone.lon + offsetLon

      // Polygon size proportional to loss magnitude
      const sizeFactor = 0.02 + rng() * 0.12 * (loss / 20000)
      const coords = _generatePatch(centreLon, centreLat, sizeFactor, rng)

      // Driver attribution
      const drivers = _yearData[year].drivers
      const driverKeys = Object.keys(drivers)
      const driverRand = rng()
      let cumD = 0
      let driver = 'other'
      for (const dk of driverKeys) {
        cumD += drivers[dk]
        if (driverRand < cumD) {
          driver = dk
          break
        }
      }

      features.push({
        type: 'Feature',
        geometry: { type: 'Polygon', coordinates: [coords] },
        properties: {
          year: year,
          areaHa: Math.round(sizeFactor ** 2 * 10000 + 50),
          driver: driver,
          confidence: ['high', 'medium', 'high', 'high', 'medium'][
            Math.floor(rng() * 5)
          ],
          country: _nearestCountry(centreLat, centreLon),
          alertDate: _randomDateInYear(year, rng),
          ndviChange: parseFloat((-0.1 - rng() * 0.35).toFixed(3))
        }
      })
    }

    return { type: 'FeatureCollection', features }
  }

  // Approximate irregular patch polygon
  function _generatePatch (cx, cy, size, rng) {
    const nVerts = 6 + Math.floor(rng() * 4)
    const coords = []
    for (let v = 0; v < nVerts; v++) {
      const angle = (v / nVerts) * 2 * Math.PI
      const r = size * (0.7 + 0.3 * rng())
      const aspectX = 1.0 + 0.5 * rng() // elongation
      coords.push([
        cx + r * aspectX * Math.cos(angle),
        cy + r * Math.sin(angle)
      ])
    }
    coords.push(coords[0]) // close ring
    return coords
  }

  function _nearestCountry (lat, lon) {
    let best = AMAZON_COUNTRIES[0].iso
    let bestDist = Infinity
    AMAZON_COUNTRIES.forEach(c => {
      const d = Math.hypot(c.lat - lat, c.lon - lon)
      if (d < bestDist) {
        bestDist = d
        best = c.iso
      }
    })
    return best
  }

  function _randomDateInYear (year, rng) {
    const start = new Date(year, 0, 1).getTime()
    const end = new Date(year, 11, 31).getTime()
    const d = new Date(start + rng() * (end - start))
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(
      2,
      '0'
    )}-${String(d.getDate()).padStart(2, '0')}`
  }

  // ---- Build protected areas (simplified) --------------------------------
  function _buildProtectedAreas () {
    const rng = _seededRandom(9999)
    const parks = [
      { name: 'Tumucumaque', lat: 1.5, lon: -54.5, size: 1.8 },
      { name: 'Xingu Indigenous Park', lat: -10.5, lon: -52.5, size: 1.5 },
      { name: 'Jaú National Park', lat: -2.5, lon: -62.0, size: 1.4 },
      { name: 'Manu National Park', lat: -11.5, lon: -71.5, size: 1.2 },
      { name: 'Yasuni National Park', lat: -1.0, lon: -75.5, size: 0.9 },
      { name: 'Serra do Divisor', lat: -8.0, lon: -73.0, size: 0.8 },
      { name: 'Alto Rio Negro', lat: 1.0, lon: -66.5, size: 1.1 },
      { name: 'REBIO Uatumã', lat: -2.0, lon: -59.0, size: 0.7 }
    ]
    const features = parks.map(p => ({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [_generatePatch(p.lon, p.lat, p.size, rng)]
      },
      properties: {
        name: p.name,
        category: 'IUCN Ia/II',
        established: 1980 + Math.floor(rng() * 30)
      }
    }))
    return { type: 'FeatureCollection', features }
  }

  // ---- Build indigenous territories -------------------------------------
  function _buildIndigenousTerritories () {
    const rng = _seededRandom(12345)
    const terrs = [
      { name: 'Yanomami', lat: 2.5, lon: -63.5, size: 2.0 },
      { name: 'Kayapó', lat: -8.5, lon: -52.5, size: 1.8 },
      { name: 'Awá', lat: -3.5, lon: -46.0, size: 0.8 },
      { name: 'Guajajara', lat: -5.0, lon: -47.0, size: 0.7 },
      { name: 'Munduruku', lat: -7.0, lon: -57.5, size: 1.3 },
      { name: 'Araweté', lat: -5.0, lon: -52.0, size: 0.6 },
      { name: 'Waorani', lat: -1.5, lon: -76.5, size: 0.9 },
      { name: 'Matsigenka', lat: -12.0, lon: -72.5, size: 1.0 }
    ]
    const features = terrs.map(t => ({
      type: 'Feature',
      geometry: {
        type: 'Polygon',
        coordinates: [_generatePatch(t.lon, t.lat, t.size, rng)]
      },
      properties: {
        name: t.name,
        country: _nearestCountry(t.lat, t.lon),
        recognised: true
      }
    }))
    return { type: 'FeatureCollection', features }
  }

  // ---- Init ---------------------------------------------------------------
  function init () {
    _buildYearData()
    // Pre-build GeoJSON for all years (cached)
    for (let y = 2000; y <= 2024; y++) {
      _geojsonData[y] = _buildGeoJSONForYear(y)
    }
    _protectedAreas = _buildProtectedAreas()
    _indigenousTerr = _buildIndigenousTerritories()
    _ready = true
    console.log('[DataStore] Initialised. Year data: 2000–2024.')
  }

  // ---- Public API ---------------------------------------------------------
  return {
    init,

    isReady: () => _ready,

    getYearData: year => _yearData[year] || null,
    getAllYearData: () => _yearData,

    getYears: () =>
      Object.keys(_yearData)
        .map(Number)
        .sort((a, b) => a - b),

    getHotspots: year =>
      _geojsonData[year] || { type: 'FeatureCollection', features: [] },
    getProtectedAreas: () => _protectedAreas,
    getIndigenousTerr: () => _indigenousTerr,

    // Country-level annual loss (split by lossFraction)
    getCountryData: year => {
      const yd = _yearData[year]
      if (!yd) return []
      return AMAZON_COUNTRIES.map(c => ({
        name: c.name,
        iso: c.iso,
        lossKm2: Math.round(yd.annualLossKm2 * c.lossFraction)
      }))
    },

    // Monthly seasonality (synthetic – dry-season (Jun–Sep) peak)
    getMonthlyPattern: () => {
      const months = [
        'Jan',
        'Feb',
        'Mar',
        'Apr',
        'May',
        'Jun',
        'Jul',
        'Aug',
        'Sep',
        'Oct',
        'Nov',
        'Dec'
      ]
      const weights = [
        0.05, 0.04, 0.05, 0.06, 0.07, 0.12, 0.16, 0.18, 0.14, 0.08, 0.05, 0.04
      ] // dry-season bias
      const avgAnnual =
        Object.values(CALIBRATION_LOSS).reduce((a, b) => a + b, 0) /
        Object.keys(CALIBRATION_LOSS).length
      return months.map((m, i) => ({
        month: m,
        lossKm2: Math.round(avgAnnual * weights[i])
      }))
    },

    AMAZON_BBOX,
    AMAZON_COUNTRIES,
    BASELINE_FOREST_KM2
  }
})()

// Auto-initialise on load
DataStore.init()
