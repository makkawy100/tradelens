/**
 * AI service — zero hardcoded secrets.
 * Priority:
 *   1. Server-side proxy at `/api/ai` (Cloudflare Pages Function using env.OPENROUTER_API_KEY).
 *   2. Optional user-supplied OpenRouter API key stored locally in browser (static-host fallback).
 */

import { API_BASE, FREE_MODELS, STORAGE_KEYS } from '../config.js';
import { fmt, storage } from '../utils.js';

export class AiNotConfiguredError extends Error {
  constructor() {
    super('AI endpoint not configured');
    this.name = 'AiNotConfiguredError';
  }
}

export function getUserApiKey() {
  return (storage.get(STORAGE_KEYS.userApiKey, '') || '').trim();
}

export function setUserApiKey(key) {
  const cleaned = String(key || '').trim();
  if (cleaned) storage.set(STORAGE_KEYS.userApiKey, cleaned);
  else storage.remove(STORAGE_KEYS.userApiKey);
}

async function callProxy(modelIds, messages) {
  if (!location.protocol.startsWith('http')) return { unavailable: true };

  const endpoints = [`${API_BASE}/api/ai`];
  if (location.hostname !== 'makkawy100.github.io') {
    endpoints.unshift('/api/ai');
  }

  for (const ep of endpoints) {
    try {
      const res = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ models: modelIds, messages }),
      });
      if (res.status === 404 || res.status === 405 || res.status === 501) {
        continue;
      }
      const data = await res.json().catch(() => null);
      if (res.status === 503 && data?.code === 'NOT_CONFIGURED') {
        continue;
      }
      if (!res.ok) {
        throw new Error(data?.error || `HTTP ${res.status}`);
      }
      if (!data?.content) throw new Error('Empty response from AI proxy');
      return { content: data.content };
    } catch (err) {
      if (err instanceof TypeError) {
        continue;
      }
      throw err;
    }
  }
  return { unavailable: true };
}

async function callOpenRouterDirect(apiKey, modelIds, messages) {
  const errors = [];
  const retries = 2;

  for (const model of modelIds) {
    for (let attempt = 1; attempt <= retries; attempt++) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${apiKey}`,
            'Content-Type': 'application/json',
            'HTTP-Referer': window.location.origin || window.location.href,
            'X-Title': 'TradeLens Portfolio Tracker',
          },
          body: JSON.stringify({ model, messages }),
        });
        const data = await res.json().catch(() => null);
        if (!res.ok) {
          errors.push(`${model}: ${data?.error?.message || `HTTP ${res.status}`}`);
          if (res.status === 401 || res.status === 403) {
            throw new Error(data?.error?.message || 'Invalid OpenRouter API key');
          }
          if (attempt < retries) await new Promise((r) => setTimeout(r, 900));
          continue;
        }
        const content = data?.choices?.[0]?.message?.content?.trim();
        if (!content) {
          errors.push(`${model}: empty response`);
          continue;
        }
        return content;
      } catch (err) {
        if (/Invalid OpenRouter API key/i.test(err.message)) throw err;
        errors.push(`${model}: ${err.message}`);
      }
    }
  }
  throw new Error(errors.join(' | ') || 'All AI models failed');
}

export async function requestAiCompletion(preferredModel, messages) {
  const allIds = FREE_MODELS.map((m) => m.id);
  const ordered = preferredModel && allIds.includes(preferredModel)
    ? [preferredModel, ...allIds.filter((id) => id !== preferredModel)]
    : allIds;

  // 1) Try server proxy first (keeps key completely secret)
  const proxyResult = await callProxy(ordered, messages);
  if (proxyResult.content) return proxyResult.content;

  // 2) Fallback to user-supplied local key (static hosts)
  const userKey = getUserApiKey();
  if (!userKey) {
    throw new AiNotConfiguredError();
  }
  return callOpenRouterDirect(userKey, ordered, messages);
}

export function buildDeepAnalysisPrompt(stats, lang, filterMode, selectedAssets) {
  const cycles = stats.cycles || [];
  const wins = cycles.filter((c) => c.pnl > 0);
  const losses = cycles.filter((c) => c.pnl < 0);
  const totalTrades = cycles.length;
  const winRate = totalTrades > 0 ? Math.round((wins.length / totalTrades) * 100) : 0;
  const avgHolding = totalTrades > 0
    ? Math.round(cycles.reduce((a, c) => a + c.holdingDays, 0) / totalTrades)
    : 0;

  const winRateScore = winRate * 0.55;
  const profitScore = stats.totalRealizedPnl > stats.totalFees ? 30 : (stats.totalRealizedPnl > 0 ? 15 : 0);
  const countScore = Math.min(15, totalTrades);
  const score = Math.min(100, Math.max(0, Math.round(winRateScore + profitScore + countScore)));

  const sortedByPnl = [...cycles].sort((a, b) => b.pnl - a.pnl);
  const best = sortedByPnl[0] || null;
  const worst = sortedByPnl[sortedByPnl.length - 1] || null;
  const avgWin = wins.length ? wins.reduce((a, c) => a + c.pnl, 0) / wins.length : 0;
  const avgLoss = losses.length ? losses.reduce((a, c) => a + c.pnl, 0) / losses.length : 0;
  const wlRatio = avgLoss !== 0 ? Math.abs(avgWin / avgLoss) : null;

  const assetsArr = Object.values(stats.assets || {});
  const totalAbsPnl = assetsArr.reduce((a, s) => a + Math.abs(s.pnl), 0) || 1;
  const topAsset = [...assetsArr].sort((a, b) => Math.abs(b.pnl) - Math.abs(a.pnl))[0];
  const concPct = topAsset ? Math.round((Math.abs(topAsset.pnl) / totalAbsPnl) * 100) : 0;
  const feeDrag = stats.totalRealizedPnl !== 0
    ? Math.round((stats.totalFees / Math.abs(stats.totalRealizedPnl)) * 100)
    : null;

  const chrono = [...cycles].sort((a, b) => a.endDate.localeCompare(b.endDate));
  let longestWin = 0, longestLoss = 0, curWin = 0, curLoss = 0;
  chrono.forEach((c) => {
    if (c.pnl > 0) { curWin++; curLoss = 0; }
    else if (c.pnl < 0) { curLoss++; curWin = 0; }
    else { curWin = 0; curLoss = 0; }
    longestWin = Math.max(longestWin, curWin);
    longestLoss = Math.max(longestLoss, curLoss);
  });

  let focus = 'You are analyzing the entire portfolio.';
  if (filterMode === 'INCLUDE') focus = `Analyzing only filtered assets: ${selectedAssets.join(', ')}.`;
  if (filterMode === 'EXCLUDE') focus = `Analyzing portfolio excluding: ${selectedAssets.join(', ')}.`;

  const metricsEn = `Win Rate: ${winRate}% (${wins.length}W / ${losses.length}L out of ${totalTrades} cycles).
Average Holding: ${avgHolding} days.
Total Fees: ${fmt(stats.totalFees)} vs Net Realized PNL: ${fmt(stats.totalRealizedPnl)}${feeDrag !== null ? ` (fees = ${feeDrag}% of realized PNL magnitude)` : ''}.
Avg Win: ${fmt(avgWin)}. Avg Loss: ${fmt(avgLoss)}.${wlRatio !== null ? ` Win/Loss ratio: ${wlRatio.toFixed(2)}.` : ''}
Best: ${best ? `${best.symbol} (${fmt(best.pnl)})` : 'N/A'}. Worst: ${worst ? `${worst.symbol} (${fmt(worst.pnl)})` : 'N/A'}.
Longest Win Streak: ${longestWin}. Longest Loss Streak: ${longestLoss}.
Concentration: ${topAsset ? `${topAsset.sym} drives ${concPct}% of realized PNL magnitude` : 'N/A'}.`;

  const metricsAr = `معدل النجاح: ${winRate}% (${wins.length} رابحة / ${losses.length} خاسرة من ${totalTrades} دورة).
متوسط أيام الاحتفاظ: ${avgHolding} يوم.
إجمالي الرسوم: ${fmt(stats.totalFees)} مقابل صافي الربح المحقق: ${fmt(stats.totalRealizedPnl)}${feeDrag !== null ? ` (الرسوم تمثل ${feeDrag}%)` : ''}.
متوسط الربح: ${fmt(avgWin)}. متوسط الخسارة: ${fmt(avgLoss)}.${wlRatio !== null ? ` نسبة الربح/الخسارة: ${wlRatio.toFixed(2)}.` : ''}
أفضل صفقة: ${best ? `${best.symbol} (${fmt(best.pnl)})` : 'لا يوجد'}. أسوأ صفقة: ${worst ? `${worst.symbol} (${fmt(worst.pnl)})` : 'لا يوجد'}.
أطول سلسلة ربح: ${longestWin}. أطول سلسلة خسارة: ${longestLoss}.
التركز: ${topAsset ? `${topAsset.sym} يمثل ${concPct}% من حجم الربح/الخسارة` : 'لا يوجد'}.`;

  const userPrompt = lang === 'ar'
    ? `أنت محلل محافظ خبير وصادق. اضبط نبرتك بدقة حسب الأرقام الفعلية (امدح القوي بوضوح وانتقد الضعيف بدقة دون مجاملة أو تهويل). ${focus}\n\n${metricsAr}\n\nأرجع JSON فقط بهذا الشكل دون أي نص إضافي:\n{"harsh_truth":"...","pattern_detected":"...","actionable_advice":"..."}\nكل النصوص داخل JSON يجب أن تكون بالعربية فقط.`
    : `You are an experienced, candid portfolio analyst. Calibrate tone strictly to the data: praise genuine strengths directly and pinpoint real weaknesses using the exact numbers below. ${focus}\n\n${metricsEn}\n\nReturn ONLY valid JSON with no extra text:\n{"harsh_truth":"...","pattern_detected":"...","actionable_advice":"..."}`;

  return {
    score,
    messages: [
      { role: 'system', content: 'Output strictly valid JSON without markdown code fences or extra commentary.' },
      { role: 'user', content: userPrompt },
    ],
  };
}
