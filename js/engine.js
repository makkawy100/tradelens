/**
 * Portfolio calculation engine:
 * - Strict FIFO lot matching (matches UI claim precisely)
 * - Ambiguity-free fee normalization (never double-counts fees)
 * - Synthetic cash tracking when CSV omits a balance column
 * - Exact TWR (sub-period geometric linking) & MWR/XIRR (Newton-Raphson + bisection fallback)
 */

import { EPS } from './config.js';

function classifyAction(rawAction) {
  const a = rawAction.toLowerCase();
  if (a.includes('deposit') || a.includes('إيداع') || a.includes('ايداع')) return 'deposit';
  if (a.includes('withdrawal') || a.includes('withdraw') || a.includes('سحب')) return 'withdrawal';
  if (a.includes('dividend') || a.includes('كوبون') || a.includes('توزيع')) return 'dividend';
  if (a.includes('buy') || a.includes('subscription') || a.includes('شراء') || a.includes('اكتتاب')) return 'buy';
  if (a.includes('sell') || a.includes('redemption') || a.includes('بيع') || a.includes('استرداد')) return 'sell';
  return 'other';
}

function resolveBuyAmounts(tx) {
  const notional = tx.price > 0 && tx.quantity > 0 ? tx.price * tx.quantity : 0;
  const tol = Math.max(0.1, notional * 0.005);

  if (tx.total > 0 && notional > 0 && tx.fees > 0) {
    if (Math.abs(tx.total - (notional + tx.fees)) <= tol) {
      return { netCost: tx.total, grossCost: notional };
    }
    if (Math.abs(tx.total - notional) <= tol) {
      return { netCost: tx.total + tx.fees, grossCost: tx.total };
    }
    return { netCost: tx.total, grossCost: Math.max(0, tx.total - tx.fees) };
  }
  if (tx.total > 0) {
    return { netCost: tx.total, grossCost: Math.max(0, tx.total - tx.fees) };
  }
  return { netCost: notional + tx.fees, grossCost: notional };
}

function resolveSellAmounts(tx) {
  const notional = tx.price > 0 && tx.quantity > 0 ? tx.price * tx.quantity : 0;
  const tol = Math.max(0.1, notional * 0.005);

  if (tx.total > 0 && notional > 0 && tx.fees > 0) {
    if (Math.abs(tx.total - (notional - tx.fees)) <= tol) {
      return { netProceeds: tx.total, grossProceeds: notional };
    }
    if (Math.abs(tx.total - notional) <= tol) {
      return { netProceeds: Math.max(0, tx.total - tx.fees), grossProceeds: tx.total };
    }
    return { netProceeds: tx.total, grossProceeds: tx.total + tx.fees };
  }
  if (tx.total > 0) {
    return { netProceeds: tx.total, grossProceeds: tx.total + tx.fees };
  }
  return { netProceeds: Math.max(0, notional - tx.fees), grossProceeds: notional };
}

function holdingDaysBetween(startIso, endIso) {
  const d1 = Date.parse(`${startIso}T00:00:00Z`);
  const d2 = Date.parse(`${endIso}T00:00:00Z`);
  if (!Number.isFinite(d1) || !Number.isFinite(d2)) return 1;
  return Math.max(1, Math.round((d2 - d1) / 86400000));
}

export function analyzePortfolio(transactions, { hasBalanceColumn = true, filterMode = 'ALL', selectedAssets = [] } = {}) {
  const selectedSet = new Set(selectedAssets.map((s) => s.toUpperCase()));
  const isIncluded = (sym) => {
    if (filterMode === 'ALL') return true;
    if (filterMode === 'INCLUDE') return selectedSet.has(sym);
    if (filterMode === 'EXCLUDE') return !selectedSet.has(sym);
    return true;
  };

  let totalDeposits = 0;
  let totalWithdrawals = 0;
  let cumDep = 0;
  let cumWith = 0;
  let cumFilteredPnl = 0;
  let syntheticCash = 0;

  const stats = Object.create(null);
  const lots = Object.create(null);
  const cycleTracker = Object.create(null);
  const tradeCount = Object.create(null);
  const completedCycles = [];

  const dailyWealth = {};
  const dailyDeposits = {};
  const dailyWithdrawals = {};
  const dailyFilteredPnl = {};

  transactions.forEach((tx) => {
    const kind = classifyAction(tx.action);
    const dateKey = tx.date;

    if (kind === 'deposit') {
      totalDeposits += tx.total;
      cumDep += tx.total;
      syntheticCash += tx.total;
    } else if (kind === 'withdrawal') {
      totalWithdrawals += tx.total;
      cumWith += tx.total;
      syntheticCash -= tx.total;
    } else if (kind === 'dividend') {
      syntheticCash += tx.total;
    }

    if (tx.symbol && (kind === 'buy' || kind === 'sell') && tx.quantity > 0) {
      const sym = tx.symbol.toUpperCase();
      if (!stats[sym]) {
        stats[sym] = {
          sym,
          boughtQty: 0,
          soldQty: 0,
          totalBuyCost: 0,
          totalSellValue: 0,
          fees: 0,
          pnl: 0,
          grossPnl: 0,
          openQty: 0,
          openCost: 0,
          totalCostOfSold: 0,
          roi: 0,
        };
      }
      if (!lots[sym]) lots[sym] = [];
      if (!cycleTracker[sym]) {
        cycleTracker[sym] = { startDate: '', lastSell: '', qty: 0, cost: 0, rev: 0, fees: 0 };
      }

      const s = stats[sym];
      const ct = cycleTracker[sym];

      if (kind === 'buy') {
        const { netCost } = resolveBuyAmounts(tx);
        const unitNetCost = netCost / tx.quantity;
        const unitFee = tx.fees / tx.quantity;

        if (s.openQty <= EPS) {
          ct.startDate = dateKey;
          ct.lastSell = '';
          ct.qty = 0;
          ct.cost = 0;
          ct.rev = 0;
          ct.fees = 0;
        }

        lots[sym].push({ qty: tx.quantity, unitNetCost, unitFee, date: dateKey });
        s.boughtQty += tx.quantity;
        s.totalBuyCost += netCost;
        s.fees += tx.fees;
        s.openQty += tx.quantity;
        s.openCost += netCost;
        syntheticCash -= netCost;

        if (isIncluded(sym)) {
          tradeCount[sym] = (tradeCount[sym] || 0) + 1;
        }
      } else {
        const { netProceeds, grossProceeds } = resolveSellAmounts(tx);
        const unitNetProceeds = netProceeds / tx.quantity;
        const unitGrossProceeds = grossProceeds / tx.quantity;
        const unitSellFee = tx.fees / tx.quantity;

        let remainingToSell = tx.quantity;
        let matchedQty = 0;
        let matchedCost = 0;
        let matchedBuyFees = 0;
        let earliestLotDate = '';

        while (remainingToSell > EPS && lots[sym].length > 0) {
          const lot = lots[sym][0];
          const take = Math.min(lot.qty, remainingToSell);
          if (!earliestLotDate) earliestLotDate = lot.date;

          matchedQty += take;
          matchedCost += take * lot.unitNetCost;
          matchedBuyFees += take * lot.unitFee;

          lot.qty -= take;
          remainingToSell -= take;
          if (lot.qty <= EPS) lots[sym].shift();
        }

        const matchedNetRev = matchedQty * unitNetProceeds;
        const matchedGrossRev = matchedQty * unitGrossProceeds;
        const matchedSellFees = matchedQty * unitSellFee;
        const tradePnl = matchedNetRev - matchedCost;
        const tradeGrossPnl = matchedGrossRev - (matchedCost - matchedBuyFees);

        s.soldQty += tx.quantity;
        s.totalSellValue += netProceeds;
        s.fees += tx.fees;
        s.pnl += tradePnl;
        s.grossPnl += tradeGrossPnl;
        s.totalCostOfSold += matchedCost;
        s.openQty = lots[sym].reduce((acc, l) => acc + l.qty, 0);
        s.openCost = lots[sym].reduce((acc, l) => acc + l.qty * l.unitNetCost, 0);
        syntheticCash += netProceeds;

        if (isIncluded(sym)) {
          cumFilteredPnl += tradePnl;
          tradeCount[sym] = (tradeCount[sym] || 0) + 1;
        }

        if (matchedQty > EPS) {
          if (!ct.startDate) ct.startDate = earliestLotDate || dateKey;
          ct.qty += matchedQty;
          ct.cost += matchedCost;
          ct.rev += matchedNetRev;
          ct.fees += matchedBuyFees + matchedSellFees;
          ct.lastSell = dateKey;

          if (s.openQty <= EPS) {
            const pnl = ct.rev - ct.cost;
            const roi = ct.cost > 0 ? (pnl / ct.cost) * 100 : 0;
            completedCycles.push({
              symbol: sym,
              startDate: ct.startDate,
              endDate: dateKey,
              qty: ct.qty,
              cost: ct.cost,
              rev: ct.rev,
              fees: ct.fees,
              pnl,
              holdingDays: holdingDaysBetween(ct.startDate, dateKey),
              roi,
              isPartial: false,
            });
            ct.startDate = '';
            ct.lastSell = '';
            ct.qty = 0;
            ct.cost = 0;
            ct.rev = 0;
            ct.fees = 0;
          }
        }
      }
    }

    const totalOpenCost = Object.values(stats).reduce((sum, st) => sum + st.openCost, 0);
    const cashAtPoint = hasBalanceColumn && Number.isFinite(tx.balance) ? tx.balance : syntheticCash;
    dailyDeposits[dateKey] = cumDep;
    dailyWithdrawals[dateKey] = cumWith;
    dailyWealth[dateKey] = cashAtPoint + totalOpenCost;
    dailyFilteredPnl[dateKey] = cumFilteredPnl;
  });

  // Flush open partial cycles (positions where part was sold and part remains open)
  Object.keys(cycleTracker).forEach((sym) => {
    const ct = cycleTracker[sym];
    if (ct.qty > EPS && ct.rev > 0) {
      const pnl = ct.rev - ct.cost;
      const roi = ct.cost > 0 ? (pnl / ct.cost) * 100 : 0;
      completedCycles.push({
        symbol: sym,
        startDate: ct.startDate || ct.lastSell,
        endDate: ct.lastSell,
        qty: ct.qty,
        cost: ct.cost,
        rev: ct.rev,
        fees: ct.fees,
        pnl,
        holdingDays: holdingDaysBetween(ct.startDate || ct.lastSell, ct.lastSell),
        roi,
        isPartial: true,
      });
    }
  });

  Object.values(stats).forEach((s) => {
    s.roi = s.totalCostOfSold > 0 ? (s.pnl / s.totalCostOfSold) * 100 : 0;
  });

  const lastTx = transactions[transactions.length - 1];
  const finalBalance = lastTx
    ? (hasBalanceColumn && Number.isFinite(lastTx.balance) ? lastTx.balance : syntheticCash)
    : 0;
  const totalOpenBook = Object.values(stats).reduce((sum, st) => sum + st.openCost, 0);
  const netWorth = finalBalance + totalOpenBook;
  const netDeposits = totalDeposits - totalWithdrawals;

  const displayStats = Object.create(null);
  let displayPnl = 0;
  let displayFees = 0;
  let displayOpen = 0;
  let displayCostOfSold = 0;
  let displayCapitalDeployed = 0;

  Object.keys(stats).forEach((sym) => {
    if (isIncluded(sym)) {
      const s = stats[sym];
      displayStats[sym] = s;
      displayPnl += s.pnl;
      displayFees += s.fees;
      displayOpen += s.openCost;
      displayCostOfSold += s.totalCostOfSold;
      displayCapitalDeployed += s.totalBuyCost;
    }
  });

  const displayCycles = completedCycles.filter((c) => isIncluded(c.symbol));
  const displayNetWorth = filterMode === 'ALL' ? netWorth : displayOpen;
  const displayCash = filterMode === 'ALL' ? finalBalance : 0;

  const grossWins = displayCycles.filter((c) => c.pnl > 0).reduce((a, c) => a + c.pnl, 0);
  const grossLosses = Math.abs(displayCycles.filter((c) => c.pnl < 0).reduce((a, c) => a + c.pnl, 0));
  const profitFactor = grossLosses > EPS ? grossWins / grossLosses : (grossWins > EPS ? Infinity : 0);
  const winCount = displayCycles.filter((c) => c.pnl > EPS).length;
  const winRate = displayCycles.length > 0 ? (winCount / displayCycles.length) * 100 : 0;

  return {
    netWorth: displayNetWorth,
    cash: displayCash,
    openCost: displayOpen,
    totalRealizedPnl: displayPnl,
    totalFees: displayFees,
    netDeposits,
    totalCapitalDeployed: displayCapitalDeployed,
    costOfSold: displayCostOfSold,
    profitFactor,
    winRate,
    assets: displayStats,
    cycles: displayCycles,
    tradeCount,
    dailyWealth,
    dailyDeposits,
    dailyWithdrawals,
    dailyFilteredPnl,
    earliestDate: transactions[0]?.date || null,
    usingSyntheticCash: !hasBalanceColumn,
    filterMode,
  };
}

export function computeTWRSeries(labels, wealthData, depData, withData) {
  if (!labels.length) return [];
  const twrPct = [0];
  let cumFactor = 1;
  let prevWealth = wealthData[0] || 0;

  for (let i = 1; i < labels.length; i++) {
    const flowToday = (depData[i] - depData[i - 1]) - (withData[i] - withData[i - 1]);
    const baseWithFlow = prevWealth + flowToday;
    const endWealth = wealthData[i];
    if (baseWithFlow > 0.01) {
      const subReturn = (endWealth - baseWithFlow) / baseWithFlow;
      cumFactor *= (1 + subReturn);
    }
    twrPct.push((cumFactor - 1) * 100);
    prevWealth = endWealth;
  }
  return twrPct;
}

function npvForRate(flows, rate) {
  let sum = 0;
  for (const f of flows) {
    sum += f.amount / Math.pow(1 + rate, f.days / 365);
  }
  return sum;
}

export function xirr(flows) {
  if (!flows.length || flows.every((f) => f.days === 0)) return 0;
  const hasPos = flows.some((f) => f.amount > 0);
  const hasNeg = flows.some((f) => f.amount < 0);
  if (!hasPos || !hasNeg) return 0;

  // Attempt Newton-Raphson first
  let rate = 0.1;
  for (let iter = 0; iter < 60; iter++) {
    let npv = 0;
    let dNpv = 0;
    for (const f of flows) {
      const yrs = f.days / 365;
      const denom = Math.pow(1 + rate, yrs);
      if (!Number.isFinite(denom) || denom === 0) return bisectionXirr(flows);
      npv += f.amount / denom;
      dNpv += (-yrs * f.amount) / (denom * (1 + rate));
    }
    if (!Number.isFinite(npv) || !Number.isFinite(dNpv) || Math.abs(dNpv) < 1e-10) break;
    const next = rate - npv / dNpv;
    if (!Number.isFinite(next) || next <= -0.999 || next > 20) break;
    if (Math.abs(next - rate) < 1e-7) return next;
    rate = next;
  }

  return bisectionXirr(flows);
}

function bisectionXirr(flows) {
  let low = -0.99;
  let high = 10.0;
  let fLow = npvForRate(flows, low);
  let fHigh = npvForRate(flows, high);

  if (!Number.isFinite(fLow) || !Number.isFinite(fHigh) || Math.sign(fLow) === Math.sign(fHigh)) {
    return 0;
  }
  for (let i = 0; i < 80; i++) {
    const mid = (low + high) / 2;
    const fMid = npvForRate(flows, mid);
    if (!Number.isFinite(fMid)) return 0;
    if (Math.abs(fMid) < 1e-6 || (high - low) < 1e-7) return mid;
    if (Math.sign(fMid) === Math.sign(fLow)) {
      low = mid;
      fLow = fMid;
    } else {
      high = mid;
      fHigh = fMid;
    }
  }
  return (low + high) / 2;
}

export function computeMWRSeries(labels, wealthData, depData, withData) {
  if (!labels.length) return [];
  const t0 = Date.parse(`${labels[0]}T00:00:00Z`);
  const result = [];

  for (let i = 0; i < labels.length; i++) {
    const flows = [];
    if (wealthData[0] > 0.01) flows.push({ days: 0, amount: -wealthData[0] });

    let prevDep = depData[0] || 0;
    let prevWith = withData[0] || 0;
    for (let j = 1; j <= i; j++) {
      const flowAmt = (depData[j] - prevDep) - (withData[j] - prevWith);
      prevDep = depData[j];
      prevWith = withData[j];
      if (Math.abs(flowAmt) > 0.01) {
        const days = (Date.parse(`${labels[j]}T00:00:00Z`) - t0) / 86400000;
        flows.push({ days, amount: -flowAmt });
      }
    }

    const elapsedDays = (Date.parse(`${labels[i]}T00:00:00Z`) - t0) / 86400000;
    flows.push({ days: elapsedDays, amount: wealthData[i] });

    if (flows.length <= 1) {
      result.push(0);
    } else if (elapsedDays < 30) {
      const totalIn = flows.filter((f) => f.amount < 0).reduce((s, f) => s - f.amount, 0);
      const totalOut = flows.filter((f) => f.amount > 0).reduce((s, f) => s + f.amount, 0);
      result.push(totalIn > 0.01 ? ((totalOut - totalIn) / totalIn) * 100 : 0);
    } else {
      result.push(xirr(flows) * 100);
    }
  }
  return result;
}
