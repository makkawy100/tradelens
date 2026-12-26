/**
 * Central application configuration & constants.
 * Secrets are NEVER stored here.
 */

export const STORAGE_KEYS = {
  data: 'portfolio_data',
  mapping: 'portfolio_csv_mapping',
  theme: 'portfolio_theme',
  lang: 'tradelens_lang',
  currency: 'tradelens_currency',
  baseCurrency: 'tradelens_base_currency',
  fxCache: 'tradelens_fx_cache',
  userName: 'portfolio_user_name',
  preferredModel: 'preferred_model',
  activePage: 'tradelens_active_page',
  sidebarCollapsed: 'tradelens_sidebar_collapsed',
  journal: 'tradelens_journal_entries',
  notes: 'tradelens_notes',
  chatHistory: 'tradelens_chat_history',
  savingsRatesCache: 'tradelens_savings_rates_cache',
  goldHistoryCache: 'tradelens_gold_history_cache',
  certRate: 'tradelens_cert_rate',
  manualTx: 'tradelens_manual_tx',
  userApiKey: 'tradelens_user_ai_key',
};

// Same-origin API routes (`/api/ai`, `/api/price`, `/api/prices`, `/api/rates`) — zero third-party domains exposed.
export const API_BASE = '';

export const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED'];
export const DEFAULT_CURRENCY = 'EGP';

export const FREE_MODELS = [
  { id: 'auto', label: 'Auto (Recommended)', labelAr: 'تلقائي (موصى به)' },
  { id: 'google/gemma-4-26b-a4b-it:free', label: 'Gemma 4 26B', labelAr: 'Gemma 4 26B' },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B', labelAr: 'Gemma 4 31B' },
  { id: 'nvidia/nemotron-3.5-lightning:free', label: 'Nemotron 3.5 Lightning', labelAr: 'Nemotron 3.5 Lightning' },
  { id: 'nvidia/nemotron-3-ultra-550b-a55b:free', label: 'Nemotron 3 Ultra 550B', labelAr: 'Nemotron 3 Ultra 550B' },
  { id: 'nvidia/nemotron-3.5-super-vl:free', label: 'Nemotron 3.5 Super VL', labelAr: 'Nemotron 3.5 Super VL' },
];

export const SAVINGS_CACHE_MS = 15 * 60 * 1000;
export const GOLD_HISTORY_CACHE_MS = 6 * 60 * 60 * 1000;
export const FX_CACHE_MS = 60 * 60 * 1000;
export const PRICE_CACHE_MS = 5 * 60 * 1000;
export const MAX_CSV_BYTES = 10 * 1024 * 1024;
export const MAX_CHAT_TURNS = 10;
export const EPS = 1e-6;
export const INITIAL_TRADES_VISIBLE = 20;

export const PAGE_TITLES = {
  dashboard: 'navDashboard',
  transactions: 'navTransactions',
  ledger: 'navLedger',
  positions: 'navPositions',
  savings: 'navSavings',
  analytics: 'navAnalytics',
  habits: 'navHabits',
  notes: 'navNotes',
  profile: 'navProfile',
};

export const REQUIRED_FIELDS = [
  { key: 'date', required: true, label: 'cmDate', candidates: ['date', 'tradedate', 'valuedate', 'executiondate', 'activitydate', 'rundate', 'orderdate', 'filledtime', 'placedtime', 'datetime', 'time', 'timestamp', 'transactiondate', 'تاريخالتنفيذ', 'التاريخ', 'تاريخ'] },
  { key: 'action', required: true, label: 'cmAction', candidates: ['action', 'type', 'transactiontype', 'transcode', 'side', 'operation', 'activity', 'description', 'buysell', 'نوعالعملية', 'العملية', 'الاجراء', 'نوع'] },
  { key: 'symbol', required: true, label: 'cmSymbol', candidates: ['symbol', 'ticker', 'asset', 'instrument', 'stockcode', 'stock', 'security', 'securityname', 'stockname', 'isin', 'code', 'details', 'كودالورقة', 'اسمالورقة', 'الرمز', 'السهم'] },
  { key: 'qty', required: true, label: 'cmQty', candidates: ['quantity', 'qty', 'filledqty', 'executedqty', 'filled', 'shares', 'noofshares', 'units', 'volume', 'الكميةالمنفذة', 'الكمية'] },
  { key: 'price', required: false, label: 'cmPrice', candidates: ['price', 'tprice', 'avgprice', 'unitprice', 'executionprice', 'priceshare', 'rate', 'سعرالتنفيذ', 'السعر'] },
  { key: 'fees', required: false, label: 'cmFees', candidates: ['fees', 'fee', 'commission', 'commissions', 'commfee', 'feescomm', 'totalfees', 'charges', 'taxes', 'tax', 'stamptax', 'totalcharges', 'العمولة', 'الرسوم'] },
  { key: 'total', required: false, label: 'cmTotal', candidates: ['total', 'amount', 'netamount', 'netvalue', 'proceeds', 'net', 'value', 'totalvalue', 'consideration', 'grossamount', 'صافىالقيمة', 'صافيالقيمة', 'الاجمالي', 'القيمة'] },
  { key: 'balance', required: false, label: 'cmBalance', candidates: ['balance', 'cashbalance', 'runningbalance', 'closingbalance', 'cash', 'الرصيد'] },
];
