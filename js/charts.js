/**
 * Chart.js renderers & HiDPI sparklines with FX conversion, PNG export,
 * allocation donut, drawdown curve, monthly PNL heatmap bar, and discipline vs PNL chart.
 */

import { EPS, STORAGE_KEYS } from './config.js';
import { computeMWRSeries, computeTWRSeries } from './engine.js';
import { getLang, t } from './i18n.js';
import { fmt, getBaseCurrency, getCssVar, getCurrency, getFxRate, slugId, storage } from './utils.js';

const instances = new Map();

function fxFactor() {
  return getFxRate(getBaseCurrency(), getCurrency()) || 1;
}

function ensureChartLib(canvasId) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return null;
  const container = canvas.parentElement;
  if (typeof window.Chart === 'undefined') {
    showChartEmpty(container, t('chartLibMissing'));
    return null;
  }
  return canvas;
}

function destroyChart(key) {
  const prev = instances.get(key);
  if (prev) {
    prev.destroy();
    instances.delete(key);
  }
}

function clearChartEmpty(container) {
  container?.querySelector('.chart-empty-msg')?.remove();
}

function showChartEmpty(container, message) {
  if (!container) return;
  let el = container.querySelector('.chart-empty-msg');
  if (!el) {
    el = document.createElement('div');
    el.className = 'chart-empty-msg';
    container.appendChild(el);
  }
  el.textContent = message;
}

function cloneMap(obj) {
  return Object.fromEntries(Object.entries(obj).map(([k, arr]) => [k, [...arr]]));
}

function filterSeriesByRange(labels, seriesMap, range) {
  if (range === 'all' || !labels.length) return { labels: [...labels], seriesMap: cloneMap(seriesMap) };
  const last = new Date(`${labels[labels.length - 1]}T00:00:00Z`);
  if (range === '1d') last.setUTCDate(last.getUTCDate() - 1);
  else if (range === '1w') last.setUTCDate(last.getUTCDate() - 7);
  else if (range === '1m') last.setUTCMonth(last.getUTCMonth() - 1);
  else if (range === '1y') last.setUTCFullYear(last.getUTCFullYear() - 1);

  const cutoffIso = last.toISOString().slice(0, 10);
  const idx = labels.findIndex((d) => d >= cutoffIso);
  const outLabels = [...labels];
  const outMap = cloneMap(seriesMap);

  if (idx === -1) {
    const lastIdx = labels.length - 1;
    return {
      labels: [labels[lastIdx]],
      seriesMap: Object.fromEntries(Object.entries(outMap).map(([k, arr]) => [k, [arr[lastIdx]]])),
    };
  }
  if (idx > 0 && labels[idx] !== cutoffIso) {
    outLabels.splice(idx, 0, cutoffIso);
    Object.values(outMap).forEach((arr) => arr.splice(idx, 0, arr[idx - 1]));
  }
  return {
    labels: outLabels.slice(idx),
    seriesMap: Object.fromEntries(Object.entries(outMap).map(([k, arr]) => [k, arr.slice(idx)])),
  };
}

function tooltipStyle() {
  return {
    backgroundColor: getCssVar('--card-bg'),
    titleColor: getCssVar('--text-main'),
    bodyColor: getCssVar('--text-sub'),
    borderColor: getCssVar('--border-color'),
    borderWidth: 1,
    padding: 12,
  };
}

function setFontDefaults() {
  if (typeof window.Chart === 'undefined') return;
  window.Chart.defaults.font.family = getLang() === 'ar' ? "'Cairo', 'Inter', sans-serif" : "'Inter', sans-serif";
  window.Chart.defaults.color = getCssVar('--text-sub') || '#858b98';
}

export function exportChartPng(chartKey) {
  const chart = instances.get(chartKey);
  if (!chart) return false;
  const url = chart.toBase64Image('image/png', 1);
  const a = document.createElement('a');
  a.href = url;
  a.download = `tradelens-${chartKey}.png`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  return true;
}

export function renderProfitChart(stats, range) {
  const canvas = ensureChartLib('cumProfitChart');
  if (!canvas) return;
  setFontDefaults();
  destroyChart('profit');

  const rawLabels = Object.keys(stats.dailyFilteredPnl || {}).sort();
  if (!rawLabels.length) {
    showChartEmpty(canvas.parentElement, t('chartEmpty'));
    const badge = document.getElementById('periodProfitBadge');
    if (badge) badge.textContent = '';
    return;
  }
  clearChartEmpty(canvas.parentElement);

  const { labels, seriesMap } = filterSeriesByRange(rawLabels, {
    pnl: rawLabels.map((d) => stats.dailyFilteredPnl[d] || 0),
    wealth: rawLabels.map((d) => stats.dailyWealth[d] || 0),
    dep: rawLabels.map((d) => stats.dailyDeposits[d] || 0),
    wd: rawLabels.map((d) => stats.dailyWithdrawals[d] || 0),
  }, range);

  const baseProfit = seriesMap.pnl[0] || 0;
  const periodProfit = seriesMap.pnl.map((p) => p - baseProfit);
  const endProfit = periodProfit[periodProfit.length - 1] || 0;
  const scale = fxFactor();
  const displayProfit = periodProfit.map((v) => v * scale);

  const startWealth = seriesMap.wealth[0] || 0;
  const startDep = seriesMap.dep[0] || 0;
  const startWd = seriesMap.wd[0] || 0;
  const netNewCap = (seriesMap.dep[seriesMap.dep.length - 1] - startDep) - (seriesMap.wd[seriesMap.wd.length - 1] - startWd);
  const base = startWealth + netNewCap;
  const endPct = base > 0 ? (endProfit / base) * 100 : null;

  const badge = document.getElementById('periodProfitBadge');
  if (badge) {
    const sign = endProfit > 0 ? '+' : '';
    const pctStr = endPct !== null ? ` (${sign}${endPct.toFixed(2)}%)` : '';
    badge.className = `period-badge ${endProfit >= 0 ? 'pos' : 'neg'}`;
    badge.textContent = `${sign}${fmt(endProfit)}${pctStr}`;
  }

  const minVal = Math.min(...displayProfit);
  const maxVal = Math.max(...displayProfit);
  const pad = Math.abs(maxVal - minVal) * 0.08 || 10;

  const ctx = canvas.getContext('2d');
  const lineColor = endProfit >= 0 ? getCssVar('--up-color') : getCssVar('--down-color');
  const grad = ctx.createLinearGradient(0, 0, 0, 280);
  grad.addColorStop(0, endProfit >= 0 ? 'rgba(0, 217, 126, 0.22)' : 'rgba(255, 84, 87, 0.22)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

  instances.set('profit', new window.Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: t('chartLPeriodProf'),
        data: displayProfit,
        borderColor: lineColor,
        backgroundColor: grad,
        borderWidth: 2.5,
        fill: true,
        tension: 0,
        pointRadius: labels.length === 1 ? 4 : 2,
        pointHoverRadius: 5,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(),
          callbacks: {
            label: (c) => `${c.dataset.label}: ${c.raw > 0 ? '+' : ''}${fmt(periodProfit[c.dataIndex])}`,
          },
        },
      },
      scales: {
        x: { grid: { color: getCssVar('--chart-grid') }, ticks: { maxTicksLimit: 8 } },
        y: { grid: { color: getCssVar('--chart-grid') }, min: minVal - pad, max: maxVal + pad },
      },
    },
  }));
}

export function renderWealthChart(stats, range, mode = 'deposits') {
  const container = document.getElementById('wealthChartContainer');
  if (container) container.classList.toggle('hidden', stats.filterMode !== 'ALL');
  if (stats.filterMode !== 'ALL') return;

  const canvas = ensureChartLib('wealthChart');
  if (!canvas) return;
  setFontDefaults();
  destroyChart('wealth');

  const rawLabels = Object.keys(stats.dailyWealth || {}).sort();
  if (!rawLabels.length) {
    showChartEmpty(canvas.parentElement, t('chartEmpty'));
    return;
  }
  clearChartEmpty(canvas.parentElement);

  const { labels, seriesMap } = filterSeriesByRange(rawLabels, {
    wealth: rawLabels.map((d) => stats.dailyWealth[d] || 0),
    dep: rawLabels.map((d) => stats.dailyDeposits[d] || 0),
    wd: rawLabels.map((d) => stats.dailyWithdrawals[d] || 0),
  }, range);

  const scale = fxFactor();
  const approxNote = document.getElementById('wealthModeApproxNote');
  const ctx = canvas.getContext('2d');
  const gridColor = getCssVar('--chart-grid');
  const upColor = getCssVar('--up-color');
  const downColor = getCssVar('--down-color');

  if (mode === 'value') {
    approxNote?.classList.remove('hidden');
    const disp = seriesMap.wealth.map((v) => v * scale);
    const minVal = Math.min(...disp);
    const maxVal = Math.max(...disp);
    const pad = Math.abs(maxVal - minVal) * 0.08 || 10;
    const grad = ctx.createLinearGradient(0, 0, 0, 280);
    grad.addColorStop(0, 'rgba(0, 217, 126, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    instances.set('wealth', new window.Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: t('chartLPortfolioValue'),
          data: disp,
          borderColor: upColor,
          backgroundColor: grad,
          borderWidth: 2.5,
          fill: true,
          tension: 0.35,
          pointRadius: labels.length === 1 ? 4 : 0,
          pointHoverRadius: 5,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: { ...tooltipStyle(), callbacks: { label: (c) => `${c.dataset.label}: ${fmt(seriesMap.wealth[c.dataIndex])}` } },
        },
        scales: {
          x: { grid: { color: gridColor }, ticks: { maxTicksLimit: 8 } },
          y: { grid: { color: gridColor }, min: minVal - pad, max: maxVal + pad },
        },
      },
    }));
  } else if (mode === 'twr' || mode === 'mwr') {
    approxNote?.classList.remove('hidden');
    const pctData = mode === 'twr'
      ? computeTWRSeries(labels, seriesMap.wealth, seriesMap.dep, seriesMap.wd)
      : computeMWRSeries(labels, seriesMap.wealth, seriesMap.dep, seriesMap.wd);
    const endPct = pctData[pctData.length - 1] || 0;
    const lineColor = endPct >= 0 ? upColor : downColor;
    const grad = ctx.createLinearGradient(0, 0, 0, 280);
    grad.addColorStop(0, endPct >= 0 ? 'rgba(0, 217, 126, 0.22)' : 'rgba(255, 84, 87, 0.22)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    const minVal = Math.min(...pctData, 0);
    const maxVal = Math.max(...pctData, 0);
    const pad = Math.abs(maxVal - minVal) * 0.1 || 5;

    instances.set('wealth', new window.Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [{
          label: mode === 'twr' ? t('chartLTwr') : t('chartLMwr'),
          data: pctData,
          borderColor: lineColor,
          backgroundColor: grad,
          borderWidth: 2.5,
          fill: true,
          tension: 0.35,
          pointRadius: labels.length === 1 ? 4 : 0,
          pointHoverRadius: 5,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { display: false },
          tooltip: {
            ...tooltipStyle(),
            callbacks: { label: (c) => `${c.dataset.label}: ${c.raw >= 0 ? '+' : ''}${c.raw.toFixed(2)}%` },
          },
        },
        scales: {
          x: { grid: { color: gridColor }, ticks: { maxTicksLimit: 8 } },
          y: {
            grid: { color: gridColor },
            min: minVal - pad,
            max: maxVal + pad,
            ticks: { callback: (v) => `${Number(v).toFixed(1)}%` },
          },
        },
      },
    }));
  } else {
    approxNote?.classList.add('hidden');
    const netDep = seriesMap.dep.map((d, i) => d - seriesMap.wd[i]);
    const dispW = seriesMap.wealth.map((v) => v * scale);
    const dispD = netDep.map((v) => v * scale);
    const allVals = [...dispW, ...dispD];
    const minVal = Math.min(...allVals);
    const maxVal = Math.max(...allVals);
    const pad = Math.abs(maxVal - minVal) * 0.08 || 10;
    const isGain = (seriesMap.wealth[seriesMap.wealth.length - 1] - netDep[netDep.length - 1]) >= 0;
    const lineColor = isGain ? upColor : downColor;
    const grad = ctx.createLinearGradient(0, 0, 0, 280);
    grad.addColorStop(0, isGain ? 'rgba(0, 217, 126, 0.2)' : 'rgba(255, 84, 87, 0.2)');
    grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

    instances.set('wealth', new window.Chart(ctx, {
      type: 'line',
      data: {
        labels,
        datasets: [
          {
            label: t('chartLWealth'),
            data: dispW,
            borderColor: lineColor,
            backgroundColor: grad,
            borderWidth: 2.5,
            fill: true,
            tension: 0,
            pointRadius: labels.length === 1 ? 4 : 2,
            pointHoverRadius: 5,
          },
          {
            label: t('chartLNetDeposits'),
            data: dispD,
            borderColor: '#3b82f6',
            borderWidth: 2,
            borderDash: [5, 5],
            fill: false,
            stepped: true,
            tension: 0,
            pointRadius: 0,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: 'index', intersect: false },
        plugins: {
          legend: { labels: { boxWidth: 12, padding: 14 } },
          tooltip: {
            ...tooltipStyle(),
            callbacks: {
              label: (c) => {
                const rawBase = c.datasetIndex === 0 ? seriesMap.wealth[c.dataIndex] : netDep[c.dataIndex];
                return `${c.dataset.label}: ${fmt(rawBase)}`;
              },
            },
          },
        },
        scales: {
          x: { grid: { color: gridColor }, ticks: { maxTicksLimit: 8 } },
          y: { grid: { color: gridColor }, min: minVal - pad, max: maxVal + pad },
        },
      },
    }));
  }
}

export function renderFeeRatioChart(stats, range) {
  const canvas = ensureChartLib('tradeFeeRatioChart');
  if (!canvas) return;
  setFontDefaults();
  destroyChart('feeRatio');

  let filtered = [...(stats.cycles || [])].sort((a, b) => a.endDate.localeCompare(b.endDate));
  if (range !== 'all' && filtered.length) {
    const last = new Date(`${filtered[filtered.length - 1].endDate}T00:00:00Z`);
    if (range === '1d') last.setUTCDate(last.getUTCDate() - 1);
    else if (range === '1w') last.setUTCDate(last.getUTCDate() - 7);
    else if (range === '1m') last.setUTCMonth(last.getUTCMonth() - 1);
    else if (range === '1y') last.setUTCFullYear(last.getUTCFullYear() - 1);
    const cutoff = last.toISOString().slice(0, 10);
    filtered = filtered.filter((c) => c.endDate >= cutoff);
  }

  const wins = filtered.filter((c) => c.pnl > 0);
  const allCycles = filtered;
  const badge = document.getElementById('feeRatioBadge');

  if (!wins.length) {
    if (badge) badge.textContent = '';
    showChartEmpty(canvas.parentElement, t('chartEmpty'));
    return;
  }
  clearChartEmpty(canvas.parentElement);

  let cumFees = 0;
  let cumPnl = 0;
  const rows = allCycles.map((c) => {
    cumFees += c.fees;
    if (c.pnl > 0) cumPnl += c.pnl;
    return {
      label: `${c.endDate.slice(5)} ${c.symbol}`,
      ratio: cumPnl > 0 ? (cumFees / cumPnl) * 100 : 0,
      cumFees,
      cumPnl,
    };
  });

  if (badge) {
    badge.className = 'period-badge warn';
    badge.textContent = `${rows[rows.length - 1].ratio.toFixed(2)}%`;
  }

  instances.set('feeRatio', new window.Chart(canvas.getContext('2d'), {
    type: 'line',
    data: {
      labels: rows.map((r) => r.label),
      datasets: [{
        label: t('chartLFeeRatio'),
        data: rows.map((r) => r.ratio),
        borderColor: '#ffb800',
        backgroundColor: 'rgba(255, 184, 0, 0.14)',
        borderWidth: 2.5,
        fill: true,
        tension: 0.35,
        pointRadius: rows.length === 1 ? 4 : 0,
        pointHoverRadius: 5,
      }],
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'index', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          ...tooltipStyle(),
          callbacks: {
            label: (c) => {
              const r = rows[c.dataIndex];
              return `${r.ratio.toFixed(2)}% (${fmt(r.cumFees)} / ${fmt(r.cumPnl)})`;
            },
          },
        },
      },
      scales: {
        x: { grid: { color: getCssVar('--chart-grid') }, ticks: { maxTicksLimit: 12 } },
        y: { grid: { color: getCssVar('--chart-grid') }, min: 0, ticks: { callback: (v) => `${v}%` } },
      },
    },
  }));
}

export function renderOtherCharts(stats) {
  const gridColor = getCssVar('--chart-grid');
  const cardBg = getCssVar('--card-bg');
  const upColor = getCssVar('--up-color');
  const downColor = getCssVar('--down-color');
  const scale = fxFactor();
  const assets = Object.values(stats.assets || {});
  const cycles = stats.cycles || [];
  const legendPos = getLang() === 'ar' ? 'left' : 'right';
  const palette = ['#00d97e', '#3b82f6', '#ffb800', '#a855f7', '#ff5457', '#06b6d4', '#f97316', '#8b5cf6'];

  // Profit Bar
  const cBar = ensureChartLib('profitBar');
  if (cBar) {
    destroyChart('profitBar');
    if (!assets.length) showChartEmpty(cBar.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cBar.parentElement);
      const sorted = [...assets].sort((a, b) => b.pnl - a.pnl);
      instances.set('profitBar', new window.Chart(cBar.getContext('2d'), {
        type: 'bar',
        data: {
          labels: sorted.map((s) => s.sym),
          datasets: [{
            label: t('chartLPnl'),
            data: sorted.map((s) => s.pnl * scale),
            backgroundColor: sorted.map((s) => (s.pnl >= 0 ? upColor : downColor)),
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              ...tooltipStyle(),
              callbacks: {
                label: (c) => {
                  const s = sorted[c.dataIndex];
                  const roi = s.totalCostOfSold > 0 ? ` (${s.roi >= 0 ? '+' : ''}${s.roi.toFixed(2)}%)` : '';
                  return `${fmt(s.pnl)}${roi}`;
                },
              },
            },
          },
          scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor } } },
        },
      }));
    }
  }

  // Fees vs Gross Profit
  const cFees = ensureChartLib('feesChart');
  if (cFees) {
    destroyChart('fees');
    const withActivity = assets.filter((s) => s.pnl !== 0 || s.fees > 0).sort((a, b) => b.fees - a.fees);
    if (!withActivity.length) showChartEmpty(cFees.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cFees.parentElement);
      instances.set('fees', new window.Chart(cFees.getContext('2d'), {
        type: 'bar',
        data: {
          labels: withActivity.map((s) => s.sym),
          datasets: [
            { label: t('chartLGross'), data: withActivity.map((s) => s.grossPnl * scale), backgroundColor: '#3b82f6', borderRadius: 6 },
            { label: t('chartLFees'), data: withActivity.map((s) => s.fees * scale), backgroundColor: '#ffb800', borderRadius: 6 },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            tooltip: {
              ...tooltipStyle(),
              callbacks: {
                label: (c) => {
                  const s = withActivity[c.dataIndex];
                  const raw = c.datasetIndex === 0 ? s.grossPnl : s.fees;
                  return `${c.dataset.label}: ${fmt(raw)}`;
                },
              },
            },
          },
          scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor } } },
        },
      }));
    }
  }

  // Trade Activity Doughnut
  const cPie = ensureChartLib('pieChart');
  if (cPie) {
    destroyChart('pie');
    const keys = Object.keys(stats.tradeCount || {}).sort((a, b) => stats.tradeCount[b] - stats.tradeCount[a]).slice(0, 8);
    if (!keys.length) showChartEmpty(cPie.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cPie.parentElement);
      instances.set('pie', new window.Chart(cPie.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: keys,
          datasets: [{
            data: keys.map((k) => stats.tradeCount[k]),
            backgroundColor: palette,
            borderWidth: 3,
            borderColor: cardBg,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '72%',
          plugins: { legend: { position: legendPos }, tooltip: tooltipStyle() },
        },
      }));
    }
  }

  // NEW: Portfolio Allocation Donut (Open Positions + Cash)
  const cAlloc = ensureChartLib('allocChart');
  if (cAlloc) {
    destroyChart('alloc');
    const openItems = assets.filter((s) => s.openCost > EPS).map((s) => ({ label: s.sym, value: s.openCost }));
    if (stats.filterMode === 'ALL' && stats.cash > EPS) {
      openItems.push({ label: t('cashLabel'), value: stats.cash });
    }
    openItems.sort((a, b) => b.value - a.value);
    if (!openItems.length) showChartEmpty(cAlloc.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cAlloc.parentElement);
      const totalAlloc = openItems.reduce((sum, x) => sum + x.value, 0) || 1;
      instances.set('alloc', new window.Chart(cAlloc.getContext('2d'), {
        type: 'doughnut',
        data: {
          labels: openItems.map((x) => x.label),
          datasets: [{
            data: openItems.map((x) => x.value * scale),
            backgroundColor: openItems.map((x, i) => (x.label === t('cashLabel') ? '#64748b' : palette[i % palette.length])),
            borderWidth: 3,
            borderColor: cardBg,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '66%',
          plugins: {
            legend: { position: legendPos },
            tooltip: {
              ...tooltipStyle(),
              callbacks: {
                label: (c) => {
                  const item = openItems[c.dataIndex];
                  return `${item.label}: ${fmt(item.value)} (${((item.value / totalAlloc) * 100).toFixed(1)}%)`;
                },
              },
            },
          },
        },
      }));
    }
  }

  // NEW: Drawdown Curve
  const cDd = ensureChartLib('drawdownChart');
  if (cDd) {
    destroyChart('drawdown');
    const ddLabels = Object.keys(stats.dailyDrawdown || {}).sort();
    if (!ddLabels.length) showChartEmpty(cDd.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cDd.parentElement);
      const ddBase = ddLabels.map((d) => stats.dailyDrawdown[d] || 0);
      instances.set('drawdown', new window.Chart(cDd.getContext('2d'), {
        type: 'line',
        data: {
          labels: ddLabels,
          datasets: [{
            label: t('statMaxDd'),
            data: ddBase.map((v) => v * scale),
            borderColor: downColor,
            backgroundColor: 'rgba(255, 84, 87, 0.16)',
            borderWidth: 2,
            fill: true,
            tension: 0.25,
            pointRadius: 0,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: { mode: 'index', intersect: false },
          plugins: {
            legend: { display: false },
            tooltip: { ...tooltipStyle(), callbacks: { label: (c) => `${fmt(ddBase[c.dataIndex])}` } },
          },
          scales: {
            x: { grid: { color: gridColor }, ticks: { maxTicksLimit: 8 } },
            y: { grid: { color: gridColor }, max: 0 },
          },
        },
      }));
    }
  }

  // NEW: Monthly Realized PNL Bar
  const cMon = ensureChartLib('monthlyPnlChart');
  if (cMon) {
    destroyChart('monthly');
    const mLabels = Object.keys(stats.monthlyPnl || {}).sort();
    if (!mLabels.length) showChartEmpty(cMon.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cMon.parentElement);
      const mVals = mLabels.map((m) => stats.monthlyPnl[m]);
      instances.set('monthly', new window.Chart(cMon.getContext('2d'), {
        type: 'bar',
        data: {
          labels: mLabels,
          datasets: [{
            label: t('chartLPnl'),
            data: mVals.map((v) => v * scale),
            backgroundColor: mVals.map((v) => (v >= 0 ? upColor : downColor)),
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { ...tooltipStyle(), callbacks: { label: (c) => `${fmt(mVals[c.dataIndex])}` } },
          },
          scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor } } },
        },
      }));
    }
  }

  // NEW: Discipline vs Trading PNL (joins Habits journal with round-trip close dates)
  const cDisc = ensureChartLib('disciplineChart');
  if (cDisc) {
    destroyChart('discipline');
    const entries = storage.getJson(STORAGE_KEYS.journal, []);
    const byDate = new Map(Array.isArray(entries) ? entries.map((e) => [e.date, e.status]) : []);
    const groups = { yes: [], no: [], none: [] };
    cycles.forEach((c) => {
      const st = byDate.get(c.endDate);
      if (st === 'yes') groups.yes.push(c.pnl);
      else if (st === 'no') groups.no.push(c.pnl);
      else groups.none.push(c.pnl);
    });
    const avg = (arr) => (arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : 0);
    if (!cycles.length || (!groups.yes.length && !groups.no.length)) {
      showChartEmpty(cDisc.parentElement, t('chartEmpty'));
    } else {
      clearChartEmpty(cDisc.parentElement);
      const rawAvgs = [avg(groups.yes), avg(groups.no), avg(groups.none)];
      instances.set('discipline', new window.Chart(cDisc.getContext('2d'), {
        type: 'bar',
        data: {
          labels: [
            `${t('disciplineFollowed')} (${groups.yes.length})`,
            `${t('disciplineBroke')} (${groups.no.length})`,
            `${t('disciplineUnlogged')} (${groups.none.length})`,
          ],
          datasets: [{
            label: t('chartLPnl'),
            data: rawAvgs.map((v) => v * scale),
            backgroundColor: [upColor, downColor, '#64748b'],
            borderRadius: 6,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: { ...tooltipStyle(), callbacks: { label: (c) => `${fmt(rawAvgs[c.dataIndex])}` } },
          },
          scales: { x: { grid: { display: false } }, y: { grid: { color: gridColor } } },
        },
      }));
    }
  }

  // Holding Period vs ROI Scatter
  const cScat = ensureChartLib('scatterChart');
  if (cScat) {
    destroyChart('scatter');
    if (!cycles.length) showChartEmpty(cScat.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cScat.parentElement);
      const pts = cycles.map((c) => ({ x: c.holdingDays, y: c.roi, sym: c.symbol }));
      instances.set('scatter', new window.Chart(cScat.getContext('2d'), {
        type: 'scatter',
        data: {
          datasets: [{
            label: 'Trades',
            data: pts,
            backgroundColor: pts.map((p) => (p.y >= 0 ? 'rgba(0, 217, 126, 0.65)' : 'rgba(255, 84, 87, 0.65)')),
            borderColor: pts.map((p) => (p.y >= 0 ? upColor : downColor)),
            pointRadius: 6,
            pointHoverRadius: 9,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: {
            legend: { display: false },
            tooltip: {
              ...tooltipStyle(),
              callbacks: { label: (c) => `${c.raw.sym}: ${c.raw.x}d, ${c.raw.y >= 0 ? '+' : ''}${c.raw.y.toFixed(2)}%` },
            },
          },
          scales: {
            x: { title: { display: true, text: t('holdingDaysAxis') }, grid: { color: gridColor }, min: 0 },
            y: { title: { display: true, text: 'ROI (%)' }, grid: { color: gridColor } },
          },
        },
      }));
    }
  }

  // Win / Loss Polar Area
  const cPol = ensureChartLib('polarChart');
  if (cPol) {
    destroyChart('polar');
    if (!cycles.length) showChartEmpty(cPol.parentElement, t('chartEmpty'));
    else {
      clearChartEmpty(cPol.parentElement);
      const wins = cycles.filter((c) => c.pnl > 0.01).length;
      const losses = cycles.filter((c) => c.pnl < -0.01).length;
      const evens = cycles.length - wins - losses;
      instances.set('polar', new window.Chart(cPol.getContext('2d'), {
        type: 'polarArea',
        data: {
          labels: [t('lWin'), t('lLoss'), t('lBreak')],
          datasets: [{
            data: [wins, losses, evens],
            backgroundColor: ['rgba(0, 217, 126, 0.6)', 'rgba(255, 84, 87, 0.6)', 'rgba(133, 139, 152, 0.55)'],
            borderColor: cardBg,
            borderWidth: 2,
          }],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          scales: { r: { grid: { color: gridColor }, ticks: { display: false } } },
          plugins: { legend: { position: legendPos }, tooltip: tooltipStyle() },
        },
      }));
    }
  }
}

export function resizeAllCharts() {
  instances.forEach((chart) => {
    try { chart.resize(); } catch { /* ignore hidden */ }
  });
}

export function drawSparkline(sym, values) {
  const canvas = document.getElementById(`spark-${slugId(sym)}`);
  if (!canvas) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const cssW = 72;
  const cssH = 22;
  canvas.width = cssW * dpr;
  canvas.height = cssH * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, cssW, cssH);

  const neutral = getCssVar('--text-muted') || '#858b98';
  const up = getCssVar('--up-color') || '#00d97e';
  const down = getCssVar('--down-color') || '#ff5457';

  if (!values || !values.length) {
    ctx.strokeStyle = neutral;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(2, cssH / 2);
    ctx.lineTo(cssW - 2, cssH / 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
    return;
  }

  const maxAbs = Math.max(...values.map((v) => Math.abs(v)), 0.0001);
  const midY = cssH / 2;
  const padX = 2;
  const gap = 2;
  const barW = Math.max(2, (cssW - padX * 2 - gap * (values.length - 1)) / values.length);
  const maxBarH = midY - 2;

  values.forEach((v, i) => {
    const x = padX + i * (barW + gap);
    const barH = Math.max(1.5, (Math.abs(v) / maxAbs) * maxBarH);
    ctx.fillStyle = v > 0 ? up : (v < 0 ? down : neutral);
    ctx.fillRect(x, v >= 0 ? midY - barH : midY, barW, barH);
  });

  ctx.strokeStyle = neutral;
  ctx.globalAlpha = 0.3;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(0, midY);
  ctx.lineTo(cssW, midY);
  ctx.stroke();
  ctx.globalAlpha = 1;
}
