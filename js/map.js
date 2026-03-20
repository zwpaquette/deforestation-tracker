/**
 * map.js
 * ------
 * Leaflet map controller for the Deforestation Tracker.
 *
 * Responsibilities
 * ----------------
 * - Initialise the primary Leaflet map (#map) and the two comparison maps
 *   (#compare-map-left, #compare-map-right).
 * - Manage tile layer basemaps (satellite, street, topo, dark).
 * - Manage data overlay layers:
 *     • Forest loss hotspot polygons  (per-year GeoJSON)
 *     • Protected area boundaries
 *     • Indigenous territory boundaries
 * - Expose MapController.update(year) to swap in a new year's data.
 * - Synchronise the two comparison maps (pan + zoom mirror via L.Map sync).
 * - Provide an animated "playback" capability via setInterval.
 * - Update the sidebar statistics panel after each year change.
 * - Bind hover/click popups on all feature layers.
 */

'use strict'

// ---------------------------------------------------------------------------
// Colour scheme (must match CSS custom properties)
// ---------------------------------------------------------------------------
const COLOURS = {
  cattle: '#E53E3E',
  soy: '#D69E2E',
  logging: '#805AD5',
  mining: '#3182CE',
  fire: '#DD6B20',
  other: '#718096',

  protected: '#48BB78',
  indigenous: '#9F7AEA',

  low: '#fef9c3',
  medium: '#fde047',
  high: '#f97316',
  veryHigh: '#dc2626'
}

// ---------------------------------------------------------------------------
// MapController
// ---------------------------------------------------------------------------
const MapController = (function () {
  // Main map state
  let _map = null
  let _currentYear = 2020
  let _hotspotLayer = null
  let _protectedLayer = null
  let _indigenousLayer = null
  let _baseLayers = {}
  let _overlaysVisible = { hotspots: true, protected: true, indigenous: false }

  // Comparison map state
  let _mapLeft = null
  let _mapRight = null
  let _hotspotLeft = null
  let _hotspotRight = null
  let _syncEnabled = false

  // ---------------------------------------------------------------------------
  // Basemap tile definitions
  // ---------------------------------------------------------------------------
  const TILE_PROVIDERS = {
    satellite: {
      url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
      opts: { attribution: '© Esri, Maxar, GeoEye', maxZoom: 18 },
      label: 'Satellite'
    },
    osm: {
      url: 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png',
      opts: { attribution: '© OpenStreetMap contributors', maxZoom: 19 },
      label: 'Street'
    },
    topo: {
      url: 'https://{s}.tile.opentopomap.org/{z}/{x}/{y}.png',
      opts: { attribution: '© OpenTopoMap contributors', maxZoom: 17 },
      label: 'Topo'
    },
    dark: {
      url: 'https://tiles.stadiamaps.com/tiles/alidade_smooth_dark/{z}/{x}/{y}{r}.png',
      opts: {
        attribution:
          '© Stadia Maps, © OpenMapTiles, © OpenStreetMap contributors',
        maxZoom: 20
      },
      label: 'Dark'
    }
  }

  // ---------------------------------------------------------------------------
  // Hotspot styling
  // ---------------------------------------------------------------------------
  function _hotspotStyle (feature) {
    const driver = feature.properties.driver || 'other'
    const colour = COLOURS[driver] || COLOURS.other
    const confidence = feature.properties.confidence
    return {
      fillColor: colour,
      color: '#fff',
      weight: confidence === 'high' ? 1.5 : 0.8,
      fillOpacity: confidence === 'high' ? 0.72 : 0.5,
      opacity: 0.9
    }
  }

  function _hotspotHighlight (feature, layer) {
    layer.on({
      mouseover (e) {
        const lyr = e.target
        lyr.setStyle({ weight: 3, color: '#FFD700', fillOpacity: 0.85 })
        lyr.bringToFront()
        _updateInfoBox(feature.properties)
      },
      mouseout (e) {
        _hotspotLayer.resetStyle(e.target)
        _clearInfoBox()
      },
      click (e) {
        _map.fitBounds(e.target.getBounds(), { maxZoom: 10 })
        _showPopup(feature.properties, e.latlng)
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Info box (top-right hover tooltip)
  // ---------------------------------------------------------------------------
  let _infoControl = null

  function _createInfoControl (map) {
    _infoControl = L.control({ position: 'topright' })
    _infoControl.onAdd = function () {
      this._div = L.DomUtil.create('div', 'map-info-box')
      this._div.innerHTML =
        '<p class="info-placeholder">Hover over a hotspot</p>'
      return this._div
    }
    _infoControl.addTo(map)
  }

  function _updateInfoBox (props) {
    if (!_infoControl) return
    const driver = props.driver.charAt(0).toUpperCase() + props.driver.slice(1)
    _infoControl._div.innerHTML = `
      <h4 class="info-title">Loss Event ${props.year}</h4>
      <table class="info-table">
        <tr><td>Area</td><td>${props.areaHa.toLocaleString()} ha</td></tr>
        <tr><td>Driver</td><td><span class="driver-badge driver-${
          props.driver
        }">${driver}</span></td></tr>
        <tr><td>Country</td><td>${props.country}</td></tr>
        <tr><td>Confidence</td><td>${props.confidence}</td></tr>
        <tr><td>Alert date</td><td>${props.alertDate}</td></tr>
        <tr><td>NDVI Δ</td><td>${props.ndviChange.toFixed(3)}</td></tr>
      </table>`
  }

  function _clearInfoBox () {
    if (!_infoControl) return
    _infoControl._div.innerHTML =
      '<p class="info-placeholder">Hover over a hotspot</p>'
  }

  // ---------------------------------------------------------------------------
  // Popup
  // ---------------------------------------------------------------------------
  function _showPopup (props, latlng) {
    const driver = props.driver.charAt(0).toUpperCase() + props.driver.slice(1)
    L.popup({ maxWidth: 280, className: 'loss-popup' })
      .setLatLng(latlng)
      .setContent(
        `
        <div class="popup-header">Deforestation Alert — ${props.year}</div>
        <div class="popup-body">
          <div class="popup-row"><span>Area lost</span><strong>${props.areaHa.toLocaleString()} ha</strong></div>
          <div class="popup-row"><span>Driver</span>
            <strong class="driver-${props.driver}">${driver}</strong></div>
          <div class="popup-row"><span>Country</span><strong>${
            props.country
          }</strong></div>
          <div class="popup-row"><span>Detection date</span><strong>${
            props.alertDate
          }</strong></div>
          <div class="popup-row"><span>NDVI change</span><strong>${props.ndviChange.toFixed(
            3
          )}</strong></div>
          <div class="popup-row"><span>Confidence</span>
            <span class="conf-badge conf-${props.confidence}">${
          props.confidence
        }</span></div>
        </div>`
      )
      .openOn(_map)
  }

  // ---------------------------------------------------------------------------
  // Protected areas styling
  // ---------------------------------------------------------------------------
  function _protectedStyle () {
    return {
      fillColor: COLOURS.protected,
      color: '#2D6A4F',
      weight: 1.5,
      fillOpacity: 0.2,
      dashArray: '4 4'
    }
  }

  // ---------------------------------------------------------------------------
  // Indigenous territory styling
  // ---------------------------------------------------------------------------
  function _indigenousStyle () {
    return {
      fillColor: COLOURS.indigenous,
      color: '#6B46C1',
      weight: 1.5,
      fillOpacity: 0.18,
      dashArray: '6 3'
    }
  }

  // ---------------------------------------------------------------------------
  // Layer management helpers
  // ---------------------------------------------------------------------------
  function _buildHotspotLayer (year) {
    const geojson = DataStore.getHotspots(year)
    return L.geoJSON(geojson, {
      style: _hotspotStyle,
      onEachFeature: _hotspotHighlight
    })
  }

  function _buildProtectedLayer () {
    return L.geoJSON(DataStore.getProtectedAreas(), {
      style: _protectedStyle,
      onEachFeature (feature, layer) {
        layer.bindTooltip(
          `<strong>${feature.properties.name}</strong><br>Protected Area`,
          { sticky: true, className: 'geo-tooltip' }
        )
      }
    })
  }

  function _buildIndigenousLayer () {
    return L.geoJSON(DataStore.getIndigenousTerr(), {
      style: _indigenousStyle,
      onEachFeature (feature, layer) {
        layer.bindTooltip(
          `<strong>${feature.properties.name}</strong><br>Indigenous Territory`,
          { sticky: true, className: 'geo-tooltip' }
        )
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Sidebar statistics update
  // ---------------------------------------------------------------------------
  function _updateSidebarStats (year) {
    const yd = DataStore.getYearData(year)
    if (!yd) return

    const fmt = n => n.toLocaleString()

    const set = (id, val) => {
      const el = document.getElementById(id)
      if (el) el.textContent = val
    }

    set('stat-annual-loss', fmt(yd.annualLossKm2) + ' km²')
    set(
      'stat-forest-cover',
      fmt(Math.round(yd.forestCoverKm2 / 1000)) + 'k km²'
    )
    set('stat-cumulative-loss', fmt(yd.cumulativeLossKm2) + ' km²')
    set('stat-hotspot-count', fmt(yd.hotspotCount))
    set('stat-ndvi-anomaly', yd.ndviAnomaly.toFixed(3))
    set('stat-regrowth', fmt(yd.regrowthKm2) + ' km²')

    // Timeline highlights
    const lossRelToBaseline = (yd.annualLossKm2 / CALIBRATION_LOSS[2000]) * 100
    const trendEl = document.getElementById('stat-trend')
    if (trendEl) {
      const dir = year > 2004 ? '▼' : '▲'
      trendEl.textContent = `${dir} ${Math.abs(100 - lossRelToBaseline).toFixed(
        1
      )}% vs 2000 baseline`
      trendEl.className = year > 2004 ? 'trend-down' : 'trend-up'
    }
  }

  // ---------------------------------------------------------------------------
  // Legend control
  // ---------------------------------------------------------------------------
  function _addLegend (map) {
    const legend = L.control({ position: 'bottomleft' })
    legend.onAdd = function () {
      const div = L.DomUtil.create('div', 'map-legend')
      div.innerHTML = `
        <h4>Loss Drivers</h4>
        ${Object.entries(COLOURS)
          .slice(0, 6)
          .map(
            ([k, v]) =>
              `<div class="legend-item">
             <span class="legend-swatch" style="background:${v}"></span>
             ${k.charAt(0).toUpperCase() + k.slice(1)}
           </div>`
          )
          .join('')}
        <hr>
        <div class="legend-item">
          <span class="legend-swatch" style="background:${
            COLOURS.protected
          };opacity:0.5"></span>
          Protected Area
        </div>
        <div class="legend-item">
          <span class="legend-swatch" style="background:${
            COLOURS.indigenous
          };opacity:0.5"></span>
          Indigenous Territory
        </div>`
      return div
    }
    legend.addTo(map)
  }

  // ---------------------------------------------------------------------------
  // Scale control + locate control
  // ---------------------------------------------------------------------------
  function _addControls (map) {
    L.control
      .scale({ metric: true, imperial: false, position: 'bottomright' })
      .addTo(map)
  }

  // ---------------------------------------------------------------------------
  // Comparison map synchronisation (manual, no plugin dependency)
  // ---------------------------------------------------------------------------
  function _syncMaps (source, target) {
    source.on('move', () => {
      if (!_syncEnabled) return
      target.setView(source.getCenter(), source.getZoom(), { animate: false })
    })
  }

  // ---------------------------------------------------------------------------
  // Public: init
  // ---------------------------------------------------------------------------
  function init () {
    const bbox = DataStore.AMAZON_BBOX
    const centre = [
      (bbox.minLat + bbox.maxLat) / 2,
      (bbox.minLon + bbox.maxLon) / 2
    ]

    // --- Primary map ---
    _map = L.map('map', { zoomControl: true, preferCanvas: true }).setView(
      centre,
      4
    )

    // Basemap layers
    Object.entries(TILE_PROVIDERS).forEach(([key, def]) => {
      _baseLayers[key] = L.tileLayer(def.url, def.opts)
    })
    _baseLayers.dark.addTo(_map) // default basemap

    // Info box
    _createInfoControl(_map)

    // Data layers
    _hotspotLayer = _buildHotspotLayer(_currentYear)
    _protectedLayer = _buildProtectedLayer()
    _indigenousLayer = _buildIndigenousLayer()

    _hotspotLayer.addTo(_map)
    _protectedLayer.addTo(_map)

    // Controls
    _addLegend(_map)
    _addControls(_map)

    // Fit to Amazon bounds
    _map.fitBounds([
      [bbox.minLat, bbox.minLon],
      [bbox.maxLat, bbox.maxLon]
    ])

    _updateSidebarStats(_currentYear)

    // --- Comparison maps ---
    const mapLeftEl = document.getElementById('compare-map-left')
    const mapRightEl = document.getElementById('compare-map-right')
    if (mapLeftEl && mapRightEl) {
      _mapLeft = L.map(mapLeftEl, {
        zoomControl: true,
        preferCanvas: true
      }).setView(centre, 4)
      _mapRight = L.map(mapRightEl, {
        zoomControl: false,
        preferCanvas: true
      }).setView(centre, 4)

      L.tileLayer(TILE_PROVIDERS.dark.url, TILE_PROVIDERS.dark.opts).addTo(
        _mapLeft
      )
      L.tileLayer(TILE_PROVIDERS.dark.url, TILE_PROVIDERS.dark.opts).addTo(
        _mapRight
      )

      _hotspotLeft = _buildHotspotLayer(2010).addTo(_mapLeft)
      _hotspotRight = _buildHotspotLayer(_currentYear).addTo(_mapRight)

      _syncEnabled = true
      _syncMaps(_mapLeft, _mapRight)
      _syncMaps(_mapRight, _mapLeft)
    }

    console.log('[MapController] Initialised. Year:', _currentYear)
  }

  // ---------------------------------------------------------------------------
  // Public: update — swap year layers
  // ---------------------------------------------------------------------------
  function update (year) {
    _currentYear = year

    // Swap hotspot layer on main map
    if (_hotspotLayer) _map.removeLayer(_hotspotLayer)
    _hotspotLayer = _buildHotspotLayer(year)
    if (_overlaysVisible.hotspots) _hotspotLayer.addTo(_map)

    _updateSidebarStats(year)
  }

  // ---------------------------------------------------------------------------
  // Public: setBasemap
  // ---------------------------------------------------------------------------
  function setBasemap (key) {
    Object.values(_baseLayers).forEach(l => _map.removeLayer(l))
    if (_baseLayers[key]) _baseLayers[key].addTo(_map)
  }

  // ---------------------------------------------------------------------------
  // Public: setOverlayVisible
  // ---------------------------------------------------------------------------
  function setOverlayVisible (overlay, visible) {
    _overlaysVisible[overlay] = visible
    const layerMap = {
      hotspots: _hotspotLayer,
      protected: _protectedLayer,
      indigenous: _indigenousLayer
    }
    const lyr = layerMap[overlay]
    if (!lyr) return
    if (visible) {
      lyr.addTo(_map)
    } else {
      _map.removeLayer(lyr)
    }
  }

  // ---------------------------------------------------------------------------
  // Public: updateCompareYear
  // ---------------------------------------------------------------------------
  function updateCompareYear (side, year) {
    if (side === 'left' && _mapLeft) {
      if (_hotspotLeft) _mapLeft.removeLayer(_hotspotLeft)
      _hotspotLeft = _buildHotspotLayer(year).addTo(_mapLeft)
    }
    if (side === 'right' && _mapRight) {
      if (_hotspotRight) _mapRight.removeLayer(_hotspotRight)
      _hotspotRight = _buildHotspotLayer(year).addTo(_mapRight)
    }
  }

  // ---------------------------------------------------------------------------
  // Public: invalidateSize (call after panel switch)
  // ---------------------------------------------------------------------------
  function invalidateSize () {
    if (_map) _map.invalidateSize()
    if (_mapLeft) _mapLeft.invalidateSize()
    if (_mapRight) _mapRight.invalidateSize()
  }

  // ---------------------------------------------------------------------------
  // Public: zoomToAmazon
  // ---------------------------------------------------------------------------
  function zoomToAmazon () {
    const bbox = DataStore.AMAZON_BBOX
    _map.fitBounds([
      [bbox.minLat, bbox.minLon],
      [bbox.maxLat, bbox.maxLon]
    ])
  }

  // ---------------------------------------------------------------------------
  // Public: getCurrentYear
  // ---------------------------------------------------------------------------
  function getCurrentYear () {
    return _currentYear
  }

  return {
    init,
    update,
    setBasemap,
    setOverlayVisible,
    updateCompareYear,
    invalidateSize,
    zoomToAmazon,
    getCurrentYear
  }
})()
