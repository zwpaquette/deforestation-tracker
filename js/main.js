/**
 * main.js
 * -------
 * Application controller for the Deforestation Tracker.
 *
 * Responsibilities
 * ----------------
 * - Bootstrap all sub-modules (DataStore is auto-initialised on load).
 * - Drive panel navigation (Map / Charts / Compare / About).
 * - Control the year slider + timeline scrubber (bidrectional sync).
 * - Drive playback animation (setInterval-based, play / pause / step).
 * - Wire up basemap toggle buttons and overlay layer checkboxes.
 * - Wire up the comparison panel year selectors and the "Sync maps" toggle.
 * - Update the year display banner and sidebar statistics on every year change.
 * - Handle window resize events (invalidate Leaflet map sizes, resize charts).
 */

'use strict'

// ---------------------------------------------------------------------------
// Application state
// ---------------------------------------------------------------------------
const AppState = {
  currentPanel: 'map', // 'map' | 'charts' | 'compare' | 'about'
  currentYear: 2020,
  minYear: 2000,
  maxYear: 2024,
  playbackActive: false,
  playbackSpeed: 800, // ms per year step
  playbackTimer: null,
  mapsInitialised: false,
  chartsInitialised: false
}

// ---------------------------------------------------------------------------
// DOM helpers
// ---------------------------------------------------------------------------
const $ = id => document.getElementById(id)
const $$ = sel => document.querySelectorAll(sel)

// ---------------------------------------------------------------------------
// PANEL NAVIGATION
// ---------------------------------------------------------------------------
function initNavigation () {
  $$('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.panel
      switchPanel(target)
      $$('.nav-btn').forEach(b => b.classList.toggle('active', b === btn))
    })
  })
}

function switchPanel (panelId) {
  // Hide all panels
  $$('.panel').forEach(p => p.classList.remove('active'))

  const el = $(`panel-${panelId}`)
  if (el) el.classList.add('active')

  AppState.currentPanel = panelId

  if (panelId === 'map') {
    // Leaflet needs invalidateSize after becoming visible
    requestAnimationFrame(() => MapController.invalidateSize())
  }

  if (panelId === 'charts') {
    if (!AppState.chartsInitialised) {
      ChartController.init()
      AppState.chartsInitialised = true
    } else {
      ChartController.resize()
    }
  }

  if (panelId === 'compare') {
    requestAnimationFrame(() => MapController.invalidateSize())
  }
}

// ---------------------------------------------------------------------------
// YEAR SLIDER
// ---------------------------------------------------------------------------
function initYearSlider () {
  const slider = $('year-slider')
  const yearLabel = $('year-display')
  const timeline = $('timeline-bar')

  if (!slider) return

  slider.min = AppState.minYear
  slider.max = AppState.maxYear
  slider.value = AppState.currentYear

  function onYearChange (year) {
    AppState.currentYear = year
    if (yearLabel) yearLabel.textContent = year
    updateTimelineScrubber(year)
    MapController.update(year)
    if (AppState.chartsInitialised) ChartController.update(year)
    updateYearBadge(year)
  }

  slider.addEventListener('input', () =>
    onYearChange(parseInt(slider.value, 10))
  )

  // Timeline bar click-to-scrub
  if (timeline) {
    timeline.addEventListener('click', e => {
      const rect = timeline.getBoundingClientRect()
      const frac = (e.clientX - rect.left) / rect.width
      const year = Math.round(
        AppState.minYear + frac * (AppState.maxYear - AppState.minYear)
      )
      slider.value = year
      onYearChange(year)
    })
  }

  // Expose update function
  AppState._syncSlider = year => {
    slider.value = year
    if (yearLabel) yearLabel.textContent = year
    updateTimelineScrubber(year)
    updateYearBadge(year)
  }
}

function updateTimelineScrubber (year) {
  const scrubber = $('timeline-scrubber')
  if (!scrubber) return
  const frac = (year - AppState.minYear) / (AppState.maxYear - AppState.minYear)
  scrubber.style.left = `${frac * 100}%`
}

function updateYearBadge (year) {
  const badge = $('current-year-badge')
  if (badge) badge.textContent = year

  // Colour badge by loss level
  const yd = DataStore.getYearData(year)
  if (yd && badge) {
    if (yd.annualLossKm2 > 20000) badge.className = 'year-badge loss-very-high'
    else if (yd.annualLossKm2 > 14000) badge.className = 'year-badge loss-high'
    else if (yd.annualLossKm2 > 8000) badge.className = 'year-badge loss-medium'
    else badge.className = 'year-badge loss-low'
  }
}

// ---------------------------------------------------------------------------
// PLAYBACK CONTROLS
// ---------------------------------------------------------------------------
function initPlayback () {
  const playBtn = $('btn-play')
  const pauseBtn = $('btn-pause')
  const prevBtn = $('btn-prev')
  const nextBtn = $('btn-next')
  const speedSel = $('playback-speed')

  if (!playBtn) return

  function step () {
    let next = AppState.currentYear + 1
    if (next > AppState.maxYear) next = AppState.minYear
    setYear(next)
  }

  function startPlayback () {
    AppState.playbackActive = true
    if (playBtn) playBtn.classList.add('hidden')
    if (pauseBtn) pauseBtn.classList.remove('hidden')
    AppState.playbackTimer = setInterval(step, AppState.playbackSpeed)
  }

  function stopPlayback () {
    AppState.playbackActive = false
    clearInterval(AppState.playbackTimer)
    if (playBtn) playBtn.classList.remove('hidden')
    if (pauseBtn) pauseBtn.classList.add('hidden')
  }

  playBtn.addEventListener('click', startPlayback)
  if (pauseBtn) pauseBtn.addEventListener('click', stopPlayback)

  if (prevBtn) {
    prevBtn.addEventListener('click', () => {
      stopPlayback()
      setYear(Math.max(AppState.minYear, AppState.currentYear - 1))
    })
  }

  if (nextBtn) {
    nextBtn.addEventListener('click', () => {
      stopPlayback()
      setYear(Math.min(AppState.maxYear, AppState.currentYear + 1))
    })
  }

  if (speedSel) {
    speedSel.addEventListener('change', () => {
      AppState.playbackSpeed = parseInt(speedSel.value, 10)
      if (AppState.playbackActive) {
        clearInterval(AppState.playbackTimer)
        AppState.playbackTimer = setInterval(step, AppState.playbackSpeed)
      }
    })
  }
}

function setYear (year) {
  AppState.currentYear = year
  if (AppState._syncSlider) AppState._syncSlider(year)
  MapController.update(year)
  if (AppState.chartsInitialised) ChartController.update(year)
}

// ---------------------------------------------------------------------------
// BASEMAP TOGGLES
// ---------------------------------------------------------------------------
function initBasemapTogles () {
  $$('.basemap-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      $$('.basemap-btn').forEach(b => b.classList.remove('active'))
      btn.classList.add('active')
      MapController.setBasemap(btn.dataset.basemap)
    })
  })
}

// ---------------------------------------------------------------------------
// OVERLAY LAYER CHECKBOXES
// ---------------------------------------------------------------------------
function initLayerToggles () {
  $$('.layer-toggle').forEach(cb => {
    cb.addEventListener('change', () => {
      MapController.setOverlayVisible(cb.dataset.layer, cb.checked)
    })
  })
}

// ---------------------------------------------------------------------------
// COMPARISON PANEL
// ---------------------------------------------------------------------------
function initComparePanel () {
  const leftSel = $('compare-year-left')
  const rightSel = $('compare-year-right')
  const syncChk = $('sync-maps')

  const years = DataStore.getYears()

  function populateSelect (sel, defaultYear) {
    if (!sel) return
    years.forEach(y => {
      const opt = document.createElement('option')
      opt.value = y
      opt.textContent = y
      if (y === defaultYear) opt.selected = true
      sel.appendChild(opt)
    })
  }

  populateSelect(leftSel, 2010)
  populateSelect(rightSel, 2020)

  if (leftSel) {
    leftSel.addEventListener('change', () => {
      MapController.updateCompareYear('left', parseInt(leftSel.value, 10))
      updateCompareStats('left', parseInt(leftSel.value, 10))
    })
  }

  if (rightSel) {
    rightSel.addEventListener('change', () => {
      MapController.updateCompareYear('right', parseInt(rightSel.value, 10))
      updateCompareStats('right', parseInt(rightSel.value, 10))
    })
  }

  // Initial compare stats
  updateCompareStats('left', 2010)
  updateCompareStats('right', 2020)
}

function updateCompareStats (side, year) {
  const yd = DataStore.getYearData(year)
  if (!yd) return
  const el = $(`compare-stats-${side}`)
  if (!el) return

  const topDriver = Object.entries(yd.drivers).sort((a, b) => b[1] - a[1])[0]
  el.innerHTML = `
    <div class="compare-stat"><span>Loss</span>
      <strong>${yd.annualLossKm2.toLocaleString()} km²</strong></div>
    <div class="compare-stat"><span>Forest cover</span>
      <strong>${Math.round(
        yd.forestCoverKm2 / 1000
      ).toLocaleString()}k km²</strong></div>
    <div class="compare-stat"><span>Hotspots</span>
      <strong>${yd.hotspotCount}</strong></div>
    <div class="compare-stat"><span>Top driver</span>
      <strong class="driver-${topDriver[0]}">${topDriver[0]}</strong></div>`

  // Compute change if both years selected
  _updateCompareDelta()
}

function _updateCompareDelta () {
  const leftSel = $('compare-year-left')
  const rightSel = $('compare-year-right')
  const deltaEl = $('compare-delta')
  if (!leftSel || !rightSel || !deltaEl) return

  const ydL = DataStore.getYearData(parseInt(leftSel.value, 10))
  const ydR = DataStore.getYearData(parseInt(rightSel.value, 10))
  if (!ydL || !ydR) return

  const delta = ydR.annualLossKm2 - ydL.annualLossKm2
  const pct = ((delta / ydL.annualLossKm2) * 100).toFixed(1)
  const dir = delta >= 0 ? '▲' : '▼'
  const cls = delta >= 0 ? 'delta-up' : 'delta-down'

  deltaEl.innerHTML = `<span class="${cls}">${dir} ${Math.abs(
    delta
  ).toLocaleString()} km² (${Math.abs(pct)}%)</span>
     <small> change in annual loss between selected years</small>`
}

// ---------------------------------------------------------------------------
// SEARCH / FILTER (bonus feature — filter hotspots by driver)
// ---------------------------------------------------------------------------
function initDriverFilter () {
  const filterSel = $('driver-filter')
  if (!filterSel) return

  // Populate options
  const drivers = ['all', 'cattle', 'soy', 'logging', 'mining', 'fire', 'other']
  drivers.forEach(d => {
    const opt = document.createElement('option')
    opt.value = d
    opt.textContent =
      d === 'all' ? 'All Drivers' : d.charAt(0).toUpperCase() + d.slice(1)
    filterSel.appendChild(opt)
  })
}

// ---------------------------------------------------------------------------
// KEYBOARD SHORTCUTS
// ---------------------------------------------------------------------------
function initKeyboardShortcuts () {
  document.addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return

    switch (e.key) {
      case 'ArrowRight':
        setYear(Math.min(AppState.maxYear, AppState.currentYear + 1))
        break
      case 'ArrowLeft':
        setYear(Math.max(AppState.minYear, AppState.currentYear - 1))
        break
      case ' ':
        e.preventDefault()
        $('btn-play')?.dispatchEvent(new Event('click'))
        break
      case '1':
        switchPanel('map')
        break
      case '2':
        switchPanel('charts')
        break
      case '3':
        switchPanel('compare')
        break
      case '4':
        switchPanel('about')
        break
    }
  })
}

// ---------------------------------------------------------------------------
// ZOOM TO AMAZON BUTTON
// ---------------------------------------------------------------------------
function initMapToolbar () {
  const zoomBtn = $('btn-zoom-amazon')
  if (zoomBtn)
    zoomBtn.addEventListener('click', () => MapController.zoomToAmazon())
}

// ---------------------------------------------------------------------------
// WINDOW RESIZE
// ---------------------------------------------------------------------------
function initResizeHandler () {
  let resizeTimer
  window.addEventListener('resize', () => {
    clearTimeout(resizeTimer)
    resizeTimer = setTimeout(() => {
      MapController.invalidateSize()
      if (AppState.chartsInitialised) ChartController.resize()
    }, 200)
  })
}

// ---------------------------------------------------------------------------
// LOADING SCREEN
// ---------------------------------------------------------------------------
function hideLoader () {
  const loader = $('loading-overlay')
  if (loader) {
    loader.style.opacity = '0'
    setTimeout(() => loader.remove(), 400)
  }
}

// ---------------------------------------------------------------------------
// BOOTSTRAP
// ---------------------------------------------------------------------------
function bootstrap () {
  // Step 1: Ensure DataStore is ready (it auto-inits on script load)
  if (!DataStore.isReady()) {
    DataStore.init()
  }

  // Step 2: Init map (always on load — critical path)
  MapController.init()
  AppState.mapsInitialised = true

  // Step 3: Wire all UI controls
  initNavigation()
  initYearSlider()
  initPlayback()
  initBasemapTogles()
  initLayerToggles()
  initComparePanel()
  initDriverFilter()
  initKeyboardShortcuts()
  initMapToolbar()
  initResizeHandler()

  // Step 4: Set initial year display
  updateYearBadge(AppState.currentYear)
  updateTimelineScrubber(AppState.currentYear)

  // Step 5: Hide loader
  hideLoader()

  console.log(
    `%c[DeforestationTracker] Ready — ${
      DataStore.getYears().length
    } years loaded.`,
    'color:#38A169;font-weight:bold;'
  )
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
document.addEventListener('DOMContentLoaded', bootstrap)
