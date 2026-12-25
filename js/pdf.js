/**
 * Professional branded PDF report exporter (jsPDF + AutoTable).
 * Supports FX-converted live quotes, dividends, expectancy, max drawdown, and local ISO date.
 * Note: For full Arabic RTL PDF output, users can use the Print / Arabic PDF button (`window.print()`).
 */

import { t } from './i18n.js';
import { showToast } from './ui/toast.js';
import { convertAmount, fmt, getBaseCurrency, getCurrency, getLocalIsoDate } from './utils.js';

const PDF_GAIN = [5, 150, 105];
const PDF_LOSS = [220, 38, 38];
const PDF_HEADER = [0, 185, 118];
const PDF_NEUTRAL = [35, 42, 54];

let cachedLogoPng = null;

async function getLogoPng() {
  if (cachedLogoPng) return cachedLogoPng;
  const res = await fetch('./assets/logo.svg');
  const svgText = await res.text();
  return new Promise((resolve, reject) => {
    const img = new Image();
    const blob = new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = 128;
      canvas.height = 128;
      canvas.getContext('2d').drawImage(img, 0, 0, 128, 128);
      cachedLogoPng = canvas.toDataURL('image/png');
      URL.revokeObjectURL(url);
      resolve(cachedLogoPng);
    };
    img.onerror = (err) => {
      URL.revokeObjectURL(url);
      reject(err);
    };
    img.src = url;
  });
}

function drawWordmark(doc, x, y, size) {
  doc.setTextColor(18, 22, 31);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(size);
  doc.text('TRADE', x, y);
  const w = doc.getTextWidth('TRADE');
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(size * 0.65);
  doc.setTextColor(120, 130, 145);
  doc.text('LENS', x + w + 2.2, y, { charSpace: 0.6 });
}

export async function exportPortfolioPdf(stats, liveQuotes = {}) {
  if (!stats?.assets || !Object.keys(stats.assets).length) {
    showToast(t('exportNoData'), 'error');
    return;
  }
  if (!window.jspdf?.jsPDF) {
    showToast(t('pdfLibMissing'), 'error');
    return;
  }

  try {
    const { jsPDF } = window.jspdf;
    const doc = new jsPDF();
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const currency = getCurrency();
    const baseCurrency = getBaseCurrency();
    const today = getLocalIsoDate();

    let logoPng = null;
    try {
      logoPng = await getLogoPng();
    } catch {
      // logo optional if offline/restricted
    }

    if (logoPng) doc.addImage(logoPng, 'PNG', 14, 10, 9, 9);
    drawWordmark(doc, logoPng ? 26 : 14, 17.2, 15);

    doc.setFontSize(9);
    doc.setTextColor(120, 130, 145);
    doc.text(`Portfolio Report (FIFO · ${currency})`, 14, 24);
    doc.text(today, pageW - 14, 24, { align: 'right' });

    const pfText = Number.isFinite(stats.profitFactor) ? stats.profitFactor.toFixed(2) : 'Inf';
    const kpiRows = [
      ['Portfolio Value (Cost Basis)', fmt(stats.netWorth)],
      ['Realized PNL (Net)', fmt(stats.totalRealizedPnl)],
      ['Dividends', fmt(stats.totalDividends || 0)],
      ['Total Return (PNL + Div)', fmt(stats.totalReturn ?? stats.totalRealizedPnl)],
      ['Total Fees', fmt(stats.totalFees)],
      ['Net Deposits', fmt(stats.netDeposits)],
      ['Completed Cycles', String(stats.cycles.length)],
      ['Win Rate', `${stats.winRate.toFixed(1)}%`],
      ['Profit Factor', pfText],
      ['Expectancy / Cycle', fmt(stats.expectancy || 0)],
      ['Max Drawdown', `${fmt(stats.maxDrawdown || 0)} (${(stats.maxDrawdownPct || 0).toFixed(1)}%)`],
    ];

    doc.autoTable({
      startY: 30,
      head: [['Metric', 'Value']],
      body: kpiRows,
      theme: 'striped',
      headStyles: { fillColor: PDF_HEADER, textColor: 255 },
      didParseCell: (data) => {
        if (data.section === 'body' && data.column.index === 1 && (data.row.index === 1 || data.row.index === 3)) {
          const val = data.row.index === 1 ? stats.totalRealizedPnl : (stats.totalReturn ?? stats.totalRealizedPnl);
          data.cell.styles.textColor = val > 0 ? PDF_GAIN : (val < 0 ? PDF_LOSS : PDF_NEUTRAL);
          data.cell.styles.fontStyle = 'bold';
        }
      },
    });

    const sortedAssets = Object.values(stats.assets).sort((a, b) => b.pnl - a.pnl);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(18, 22, 31);
    doc.text('Aggregated Performance by Asset', 14, doc.lastAutoTable.finalY + 11);

    doc.autoTable({
      startY: doc.lastAutoTable.finalY + 14,
      head: [['Asset', 'Buy Cost', 'Sell Value', 'Fees', 'Realized PNL', 'Div', 'ROI %', 'Open Cost', 'Unrealized']],
      body: sortedAssets.map((s) => {
        const roi = s.totalCostOfSold > 0 ? `${s.roi.toFixed(2)}%` : '-';
        const q = liveQuotes[s.sym];
        const pxBase = q?.price > 0 ? convertAmount(q.price, q.currency, baseCurrency) : null;
        const upnl = s.openQty > 0 && pxBase !== null ? fmt(pxBase * s.openQty - s.openCost) : '-';
        return [
          s.sym,
          fmt(s.totalBuyCost),
          fmt(s.totalSellValue),
          fmt(s.fees),
          fmt(s.pnl),
          fmt(s.dividends || 0),
          roi,
          s.openQty > 0 ? fmt(s.openCost) : 'Closed',
          upnl,
        ];
      }),
      theme: 'striped',
      headStyles: { fillColor: PDF_HEADER, textColor: 255 },
      styles: { fontSize: 7 },
      didParseCell: (data) => {
        if (data.section === 'body' && (data.column.index === 4 || data.column.index === 6)) {
          const asset = sortedAssets[data.row.index];
          if (asset) {
            data.cell.styles.textColor = asset.pnl > 0 ? PDF_GAIN : (asset.pnl < 0 ? PDF_LOSS : PDF_NEUTRAL);
            data.cell.styles.fontStyle = 'bold';
          }
        }
      },
    });

    if (stats.cycles.length > 0) {
      const sortedCycles = [...stats.cycles].sort((a, b) => b.endDate.localeCompare(a.endDate)).slice(0, 60);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(18, 22, 31);
      doc.text(`Completed Round Trips (${sortedCycles.length} of ${stats.cycles.length})`, 14, doc.lastAutoTable.finalY + 11);

      doc.autoTable({
        startY: doc.lastAutoTable.finalY + 14,
        head: [['Open', 'Close', 'Asset', 'Qty', 'Cost', 'Revenue', 'Fees', 'PNL']],
        body: sortedCycles.map((c) => [
          c.startDate,
          c.endDate,
          c.isPartial ? `${c.symbol} *` : c.symbol,
          c.qty.toLocaleString('en-US', { maximumFractionDigits: 2 }),
          fmt(c.cost),
          fmt(c.rev),
          fmt(c.fees),
          fmt(c.pnl),
        ]),
        theme: 'striped',
        headStyles: { fillColor: PDF_HEADER, textColor: 255 },
        styles: { fontSize: 7.5 },
        didParseCell: (data) => {
          if (data.section === 'body' && data.column.index === 7) {
            const c = sortedCycles[data.row.index];
            if (c) {
              data.cell.styles.textColor = c.pnl > 0 ? PDF_GAIN : (c.pnl < 0 ? PDF_LOSS : PDF_NEUTRAL);
              data.cell.styles.fontStyle = 'bold';
            }
          }
        },
      });
    }

    const totalPages = doc.internal.getNumberOfPages();
    for (let p = 1; p <= totalPages; p++) {
      doc.setPage(p);
      doc.setFontSize(7.5);
      doc.setTextColor(150);
      doc.text('TradeLens — Generated locally in your browser', 14, pageH - 10);
      doc.text(`Page ${p} / ${totalPages}`, pageW - 14, pageH - 10, { align: 'right' });
    }

    doc.save(`tradelens-report-${today}.pdf`);
    showToast(t('exportSuccessPdf'), 'success');
  } catch (err) {
    showToast(err?.message || 'PDF export failed', 'error');
  }
}
