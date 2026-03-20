/**
 * charts.js
 * ---------
 * Chart.js chart initialisation and update layer for the Deforestation Tracker.
 *
 * Charts managed
 * --------------
 * 1. annualLossChart      – Bar chart: annual gross forest loss 2000–2024 (km²)
 * 2. cumulativeLossChart  – Line chart: cumulative forest loss 2000–2024
 * 3. driverChart          – Doughnut: proximate drivers for selected year
 * 4. countryChart         – Horizontal bar: per-country loss for selected year
 * 5. seasonalChart        – Radar: monthly deforestation seasonality
 * 6. ndviChart            – Scatter: NDVI anomaly vs annual loss (trend)
 *
 * Each chart is created once (_init) then updated via ChartController.update(year).
 * Individual canvas elements are referenced by ID matching index.html.
 *
 * Global Chart.js defaults are set here for consistent dark-theme styling.
 */

'use strict'

// ---------------------------------------------------------------------------
// Palette (mirrors CSS custom properties)
// ---------------------------------------------------------------------------
const CHART_COLOURS = {
  primary: '#38A169', // forest green
  loss: '#E53E3E', // deforestation red
  accent: '#00D4FF', // cyan
  warning: '#D69E2E', // amber
  surface: '#1E2D3D',
  text: '#CBD5E0',
  gridline: 'rgba(255,255,255,0.06)',

  drivers: {
    cattle: '#E53E3E',
    soy: '#D69E2E',
    logging: '#805AD5',
    mining: '#3182CE',
    fire: '#DD6B20',
    other: '#718096'
  }
}

// ---------------------------------------------------------------------------
// Apply global Chart.js defaults for dark theme
// ---------------------------------------------------------------------------
function _applyChartDefaults () {
  Chart.defaults.color = CHART_COLOURS.text
  Chart.defaults.borderColor = CHART_COLOURS.gridline
  Chart.defaults.font.family = "'Inter', 'Segoe UI', sans-serif"
  Chart.defaults.font.size = 12
  Chart.defaults.plugins.legend.labels.color = CHART_COLOURS.text
  Chart.defaults.plugins.tooltip.backgroundColor = '#1E2D3D'
  Chart.defaults.plugins.tooltip.titleColor = '#FFFFFF'
  Chart.defaults.plugins.tooltip.bodyColor = CHART_COLOURS.text
  Chart.defaults.plugins.tooltip.borderColor = 'rgba(255,255,255,0.1)'
  Chart.defaults.plugins.tooltip.borderWidth = 1
  Chart.defaults.plugins.tooltip.padding = 10
  Chart.defaults.plugins.tooltip.cornerRadius = 6
}

// ---------------------------------------------------------------------------
// ChartController
// ---------------------------------------------------------------------------
const ChartController = (function () {
  let _charts = {}
  let _currentYear = 2020

  // ------------- Scales shared across charts ----------------------------
  const _scaleX = title => ({
    type: 'category',
    grid: { color: CHART_COLOURS.gridline },
    ticks: { color: CHART_COLOURS.text },
    title: title
      ? { display: true, text: title, color: CHART_COLOURS.text }
      : undefined
  })

  const _scaleY = title => ({
    grid: { color: CHART_COLOURS.gridline },
    ticks: { color: CHART_COLOURS.text },
    title: title
      ? { display: true, text: title, color: CHART_COLOURS.text }
      : undefined
  })

  // ---------------------------------------------------------------------------
  // 1. Annual Loss Bar Chart
  // ---------------------------------------------------------------------------
  function _initAnnualLossChart () {
    const years = DataStore.getYears()
    const lossData = years.map(y => DataStore.getYearData(y).annualLossKm2)

    // Colour bars by intensity bracket
    const backgroundColors = lossData.map(loss => {
      if (loss > 20000) return CHART_COLOURS.loss
      if (loss > 12000) return CHART_COLOURS.warning
      return CHART_COLOURS.primary
    })

    _charts.annualLoss = new Chart(document.getElementById('annualLossChart'), {
      type: 'bar',
      data: {
        labels: years.map(String),
        datasets: [
          {
            label: 'Annual Forest Loss (km²)',
            data: lossData,
            backgroundColor: backgroundColors,
            borderColor: backgroundColors.map(c => c + 'CC'),
            borderWidth: 1,
            borderRadius: 2
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: ctx => ` ${ctx.parsed.y.toLocaleString()} km²`,
              afterLabel: ctx => {
                const y = years[ctx.dataIndex]
                const d = DataStore.getYearData(y).drivers
                const top = Object.entries(d).sort((a, b) => b[1] - a[1])[0]
                return `Top driver: ${top[0]} (${(top[1] * 100).toFixed(0)}%)`
              }
            }
          },
          annotation: {
            annotations: {
              peakLine: {
                type: 'line',
                xMin: '2004',
                xMax: '2004',
                borderColor: 'rgba(255,215,0,0.6)',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                  content: 'Peak 2004',
                  display: true,
                  position: 'end',
                  color: '#FFD700',
                  font: { size: 11 }
                }
              },
              pppLine: {
                type: 'line',
                xMin: '2012',
                xMax: '2012',
                borderColor: 'rgba(56,161,105,0.6)',
                borderWidth: 2,
                borderDash: [6, 3],
                label: {
                  content: 'Historic low 2012',
                  display: true,
                  position: 'start',
                  color: '#68D391',
                  font: { size: 11 }
                }
              }
            }
          }
        },
        scales: {
          x: _scaleX('Year'),
          y: _scaleY('km²')
        }
      }
    })
  }

  // ---------------------------------------------------------------------------
  // 2. Cumulative Loss Line Chart
  // ---------------------------------------------------------------------------
  function _initCumulativeLossChart () {
    const years = DataStore.getYears()
    const cumData = years.map(y => DataStore.getYearData(y).cumulativeLossKm2)
    const fcData = years.map(y => DataStore.getYearData(y).forestCoverKm2)

    _charts.cumulative = new Chart(
      document.getElementById('cumulativeLossChart'),
      {
        type: 'line',
        data: {
          labels: years.map(String),
          datasets: [
            {
              label: 'Cumulative Loss (km²)',
              data: cumData,
              borderColor: CHART_COLOURS.loss,
              backgroundColor: 'rgba(229,62,62,0.15)',
              fill: true,
              tension: 0.35,
              pointRadius: 3,
              yAxisID: 'y'
            },
            {
              label: 'Remaining Forest Cover (km²)',
              data: fcData,
              borderColor: CHART_COLOURS.primary,
              backgroundColor: 'rgba(56,161,105,0.10)',
              fill: true,
              tension: 0.35,
              pointRadius: 3,
              yAxisID: 'y1',
              borderDash: [3, 3]
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: { legend: { position: 'top' } },
          scales: {
            x: _scaleX('Year'),
            y: { ..._scaleY('Cumulative Loss (km²)'), position: 'left' },
            y1: {
              ..._scaleY('Forest Cover (km²)'),
              position: 'right',
              grid: { drawOnChartArea: false }
            }
          }
        }
      }
    )
  }

  // ---------------------------------------------------------------------------
  // 3. Driver Doughnut Chart
  // ---------------------------------------------------------------------------
  function _initDriverChart () {
    const drivers = DataStore.getYearData(_currentYear).drivers
    const labels = Object.keys(drivers).map(
      k => k.charAt(0).toUpperCase() + k.slice(1)
    )
    const values = Object.values(drivers).map(v =>
      parseFloat((v * 100).toFixed(1))
    )
    const colours = Object.keys(drivers).map(
      k => CHART_COLOURS.drivers[k] || CHART_COLOURS.drivers.other
    )

    _charts.driver = new Chart(document.getElementById('driverChart'), {
      type: 'doughnut',
      data: {
        labels,
        datasets: [
          {
            data: values,
            backgroundColor: colours,
            borderColor: '#0F1923',
            borderWidth: 3,
            hoverOffset: 10
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'right',
            labels: { padding: 14, usePointStyle: true }
          },
          tooltip: {
            callbacks: {
              label: ctx => ` ${ctx.label}: ${ctx.parsed.toFixed(1)}%`
            }
          }
        },
        cutout: '62%'
      }
    })
  }

  // ---------------------------------------------------------------------------
  // 4. Country Horizontal Bar Chart
  // ---------------------------------------------------------------------------
  function _initCountryChart () {
    const countryData = DataStore.getCountryData(_currentYear).sort(
      (a, b) => b.lossKm2 - a.lossKm2
    )

    _charts.country = new Chart(document.getElementById('countryChart'), {
      type: 'bar',
      data: {
        labels: countryData.map(c => c.name),
        datasets: [
          {
            label: 'Forest Loss (km²)',
            data: countryData.map(c => c.lossKm2),
            backgroundColor: countryData.map(
              (_, i) => `hsla(${160 - i * 18},60%,50%,0.75)`
            ),
            borderColor: 'rgba(255,255,255,0.1)',
            borderWidth: 1,
            borderRadius: 4
          }
        ]
      },
      options: {
        indexAxis: 'y',
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          x: _scaleY('km²'),
          y: _scaleX()
        }
      }
    })
  }

  // ---------------------------------------------------------------------------
  // 5. Seasonal Radar Chart
  // ---------------------------------------------------------------------------
  function _initSeasonalChart () {
    const monthly = DataStore.getMonthlyPattern()
    const labels = monthly.map(m => m.month)
    const values = monthly.map(m => m.lossKm2)

    _charts.seasonal = new Chart(document.getElementById('seasonalChart'), {
      type: 'radar',
      data: {
        labels,
        datasets: [
          {
            label: 'Monthly Avg Loss (km²)',
            data: values,
            borderColor: CHART_COLOURS.accent,
            backgroundColor: 'rgba(0,212,255,0.12)',
            pointBackgroundColor: CHART_COLOURS.accent,
            pointRadius: 4,
            fill: true,
            tension: 0.1
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          r: {
            grid: { color: CHART_COLOURS.gridline },
            ticks: { color: CHART_COLOURS.text, backdropColor: 'transparent' },
            angleLines: { color: CHART_COLOURS.gridline },
            pointLabels: { color: CHART_COLOURS.text, font: { size: 12 } }
          }
        },
        plugins: { legend: { position: 'top' } }
      }
    })
  }

  // ---------------------------------------------------------------------------
  // 6. NDVI vs Loss Scatter Chart
  // ---------------------------------------------------------------------------
  function _initNdviScatterChart () {
    const years = DataStore.getYears()
    const points = years.map(y => {
      const yd = DataStore.getYearData(y)
      return {
        x: yd.annualLossKm2,
        y: yd.ndviAnomaly,
        year: y
      }
    })

    // Linear regression for trendline
    const n = points.length
    const sumX = points.reduce((s, p) => s + p.x, 0)
    const sumY = points.reduce((s, p) => s + p.y, 0)
    const sumXY = points.reduce((s, p) => s + p.x * p.y, 0)
    const sumX2 = points.reduce((s, p) => s + p.x * p.x, 0)
    const slope = (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX)
    const intercept = (sumY - slope * sumX) / n
    const xRange = [
      Math.min(...points.map(p => p.x)),
      Math.max(...points.map(p => p.x))
    ]
    const trendPoints = xRange.map(x => ({ x, y: slope * x + intercept }))

    _charts.ndvi = new Chart(document.getElementById('ndviChart'), {
      type: 'scatter',
      data: {
        datasets: [
          {
            label: 'Year (loss vs NDVI anomaly)',
            data: points,
            backgroundColor: CHART_COLOURS.warning,
            borderColor: '#F6AD55',
            pointRadius: 6,
            pointHoverRadius: 9
          },
          {
            label: 'Trend',
            data: trendPoints,
            type: 'line',
            borderColor: 'rgba(229,62,62,0.6)',
            borderWidth: 2,
            borderDash: [5, 5],
            pointRadius: 0,
            fill: false
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: { position: 'top' },
          tooltip: {
            callbacks: {
              label: ctx => {
                if (ctx.dataset.label.startsWith('Trend')) return null
                const pt = ctx.raw
                return ` ${
                  pt.year
                }: Loss ${pt.x.toLocaleString()} km², NDVI Δ ${pt.y.toFixed(4)}`
              }
            }
          }
        },
        scales: {
          x: _scaleY('Annual Loss (km²)'),
          y: _scaleY('NDVI Anomaly')
        }
      }
    })
  }

  // ---------------------------------------------------------------------------
  // Public: init
  // ---------------------------------------------------------------------------
  function init () {
    _applyChartDefaults()
    _initAnnualLossChart()
    _initCumulativeLossChart()
    _initDriverChart()
    _initCountryChart()
    _initSeasonalChart()
    _initNdviScatterChart()
    console.log('[ChartController] All charts initialised.')
  }

  // ---------------------------------------------------------------------------
  // Public: update(year) — refresh year-sensitive charts
  // ---------------------------------------------------------------------------
  function update (year) {
    _currentYear = year

    // Update driver doughnut
    const drivers = DataStore.getYearData(year).drivers
    _charts.driver.data.datasets[0].data = Object.values(drivers).map(v =>
      parseFloat((v * 100).toFixed(1))
    )
    _charts.driver.update()

    // Update country bar
    const countryData = DataStore.getCountryData(year).sort(
      (a, b) => b.lossKm2 - a.lossKm2
    )
    _charts.country.data.datasets[0].data = countryData.map(c => c.lossKm2)
    _charts.country.update()

    // Highlight the active year bar in annualLossChart
    const years = DataStore.getYears()
    const idx = years.indexOf(year)
    _charts.annualLoss.data.datasets[0].borderWidth = years.map((_, i) =>
      i === idx ? 3 : 1
    )
    _charts.annualLoss.update('none')
  }

  // ---------------------------------------------------------------------------
  // Public: resize (call after panel switch to force re-render)
  // ---------------------------------------------------------------------------
  function resize () {
    Object.values(_charts).forEach(c => c && c.resize())
  }

  return { init, update, resize }
})()
