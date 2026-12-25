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
  userName: 'portfolio_user_name',
  preferredModel: 'preferred_model',
  activePage: 'tradelens_active_page',
  sidebarCollapsed: 'tradelens_sidebar_collapsed',
  journal: 'tradelens_journal_entries',
  notes: 'tradelens_notes',
  savingsRatesCache: 'tradelens_savings_rates_cache',
  certRate: 'tradelens_cert_rate',
  userApiKey: 'tradelens_user_openrouter_key',
};

export const API_BASE = 'https://tradelens-api.makkawy100.workers.dev';

export const CURRENCIES = ['EGP', 'USD', 'EUR', 'SAR', 'AED'];
export const DEFAULT_CURRENCY = 'EGP';

export const FREE_MODELS = [
  { id: 'openrouter/free', label: 'Auto Free Router' },
  { id: 'nvidia/nemotron-3-super-120b-a12b:free', label: 'Nemotron 3 Super 120B' },
  { id: 'google/gemma-4-31b-it:free', label: 'Gemma 4 31B' },
  { id: 'openai/gpt-oss-120b:free', label: 'GPT-OSS 120B' },
  { id: 'meta-llama/llama-3.3-70b-instruct:free', label: 'Llama 3.3 70B' },
  { id: 'qwen/qwen3-next-80b-a3b-instruct:free', label: 'Qwen3 Next 80B' },
];

export const SAVINGS_CACHE_MS = 15 * 60 * 1000;
export const PRICE_CACHE_MS = 5 * 60 * 1000;
export const EPS = 1e-6;
export const INITIAL_TRADES_VISIBLE = 20;

export const PAGE_TITLES = {
  dashboard: 'navDashboard',
  transactions: 'navTransactions',
  positions: 'navPositions',
  savings: 'navSavings',
  analytics: 'navAnalytics',
  habits: 'navHabits',
  notes: 'navNotes',
  profile: 'navProfile',
};

export const REQUIRED_FIELDS = [
  { key: 'date', required: true, label: 'cmDate', candidates: ['date', 'time', 'transactiondate', 'tradedate', 'valuedate', 'executiondate', 'timestamp', 'التاريخ'] },
  { key: 'action', required: true, label: 'cmAction', candidates: ['action', 'type', 'transactiontype', 'side', 'operation', 'activity', 'description', 'نوع', 'العملية', 'الاجراء'] },
  { key: 'symbol', required: true, label: 'cmSymbol', candidates: ['symbol', 'ticker', 'asset', 'stock', 'security', 'instrument', 'stockname', 'stockcode', 'code', 'الرمز', 'السهم'] },
  { key: 'qty', required: true, label: 'cmQty', candidates: ['quantity', 'qty', 'shares', 'units', 'volume', 'noofshares', 'الكمية'] },
  { key: 'price', required: true, label: 'cmPrice', candidates: ['price', 'unitprice', 'executionprice', 'rate', 'avgprice', 'السعر'] },
  { key: 'fees', required: false, label: 'cmFees', candidates: ['fees', 'fee', 'commission', 'commissions', 'charges', 'taxes', 'tax', 'totalcharges', 'الرسوم', 'العمولة'] },
  { key: 'total', required: true, label: 'cmTotal', candidates: ['total', 'amount', 'net', 'netamount', 'value', 'totalvalue', 'consideration', 'grossamount', 'الاجمالي', 'القيمة'] },
  { key: 'balance', required: false, label: 'cmBalance', candidates: ['balance', 'cash', 'cashbalance', 'runningbalance', 'closingbalance', 'الرصيد'] },
];
