import { totalTokens, type Usage } from './model.js';

/**
 * API list prices in USD per million tokens, read on 2026-12-24 from:
 * - https://platform.claude.com/docs/en/about-claude/pricing
 * - https://developers.openai.com/api/docs/pricing
 * - https://aistudio.google.com/docs/pricing
 *
 * Costs are estimates: people on a subscription pay no per-token price, and
 * discounts or regional prices are not in the logs. A model that is not listed
 * has no cost, never a guessed one. Raise INDEX_VERSION when a price changes,
 * because costs are stored in the cache index.
 */
export const PRICES_DATE = '2026-12-24';

/** Where the prices come from, to show next to a cost. */
export const PRICE_PAGES = [
  { name: 'Anthropic', url: 'https://platform.claude.com/docs/en/about-claude/pricing' },
  { name: 'OpenAI', url: 'https://developers.openai.com/api/docs/pricing' },
  { name: 'Google', url: 'https://aistudio.google.com/docs/pricing' },
] as const;

interface Rate {
  input: number;
  output: number;
  cacheRead: number;
  /** 5-minute cache writes for Claude, the shorter TTL for OpenAI. */
  cacheWrite5m: number;
  cacheWrite1h: number;
}

interface Price extends Rate {
  /** The whole request costs this when its prompt is longer than `over` tokens. */
  long?: Rate & { over: number };
  /** Price multiplier for fast mode, where the model has one. */
  fast?: number;
  /** Prices for requests before this time (epoch ms). */
  before?: { time: number; rate: Rate };
}

const rate = (
  input: number,
  cacheWrite5m: number,
  cacheWrite1h: number,
  cacheRead: number,
  output: number,
): Rate => ({ input, cacheWrite5m, cacheWrite1h, cacheRead, output });

/** No separate price for cache writes: they cost the same as input. */
const plain = (input: number, cacheRead: number, output: number): Rate =>
  rate(input, input, input, cacheRead, output);

const FABLE_5_2: Price = { ...rate(8, 10, 16, 0.2, 40), fast: 2 };
const FABLE_5_1 = rate(10, 12.5, 20, 0.25, 50);
const FABLE_5 = rate(10, 12.5, 20, 1, 50);
const OPUS = rate(5, 6.25, 10, 0.5, 25);
const OPUS_4 = rate(15, 18.75, 30, 1.5, 75);
const SONNET_4 = rate(3, 3.75, 6, 0.3, 15);

const GPT_LONG = 272_000;
const gpt6 = (short: Rate, long: Rate): Price => ({ ...short, long: { over: GPT_LONG, ...long } });
const GEMINI_3_1_PRO: Price = {
  ...plain(2, 0.2, 12),
  long: { over: 200_000, ...plain(4, 0.4, 18) },
};
const GEMINI_FLASH: Price = {
  ...plain(1.5, 0.15, 7.5),
  before: { time: Date.UTC(2027, 0, 1), rate: plain(0.75, 0.075, 3.75) },
};

const PRICES: Record<string, Price> = {
  'claude-fable-5-2': FABLE_5_2,
  'claude-mythos-5-2': FABLE_5_2,
  'claude-fable-5-1': FABLE_5_1,
  'claude-mythos-5-1': FABLE_5_1,
  'claude-fable-5': FABLE_5,
  'claude-mythos-5': FABLE_5,
  'claude-opus-5-6': { ...rate(4, 5, 8, 0.2, 20), fast: 2 },
  'claude-opus-5-5': { ...rate(4, 5, 8, 0.2, 20), fast: 2 },
  'claude-opus-5': { ...OPUS, fast: 2 },
  'claude-opus-4-8': OPUS,
  'claude-opus-4-7': OPUS,
  'claude-opus-4-6': OPUS,
  'claude-opus-4-5': OPUS,
  'claude-opus-4-1': OPUS_4,
  'claude-opus-4': OPUS_4,
  'claude-sonnet-5-6': rate(2, 2.5, 4, 0.1, 10),
  'claude-sonnet-5-5': rate(2, 2.5, 4, 0.1, 10),
  'claude-sonnet-5': rate(2, 2.5, 4, 0.2, 10),
  'claude-sonnet-4-6': SONNET_4,
  'claude-sonnet-4-5': SONNET_4,
  'claude-sonnet-4': SONNET_4,
  'claude-haiku-5-5': {
    ...rate(0.1, 0.125, 0.2, 0.01, 0.5),
    long: { over: 100_000, ...rate(0.5, 0.625, 1, 0.05, 2.5) },
  },
  'claude-haiku-4-5': rate(1, 1.25, 2, 0.1, 5),

  // Long prompts: checked again on 2026-12-18.
  'gpt-6.3-astra': gpt6(rate(8, 10, 20, 0.4, 40), rate(16, 20, 40, 0.8, 60)),
  'gpt-6.2-astra': gpt6(rate(8, 10, 20, 0.4, 40), rate(16, 20, 40, 0.8, 60)),
  'gpt-6.2-sol': gpt6(rate(2, 2.5, 5, 0.1, 10), rate(4, 5, 10, 0.2, 15)),
  'gpt-6.1-sol': gpt6(rate(2, 2.5, 5, 0.1, 10), rate(4, 5, 10, 0.2, 15)),
  'gpt-6.1-terra': gpt6(rate(1, 1.25, 2.5, 0.05, 5), rate(2, 2.5, 5, 0.1, 7.5)),
  'gpt-6-astra': gpt6(rate(10, 12.5, 25, 1, 50), rate(20, 25, 50, 2, 75)),
  'gpt-6-sol': gpt6(rate(2, 2.5, 5, 0.2, 10), rate(4, 5, 10, 0.4, 15)),
  'gpt-6-luna': gpt6(rate(0.1, 0.125, 0.25, 0.01, 0.5), rate(0.2, 0.25, 0.5, 0.02, 0.75)),
  'gpt-5.6-sol': {
    ...rate(5, 6.25, 12.5, 0.5, 30),
    long: { over: GPT_LONG, ...plain(10, 1, 45) },
  },
  'gpt-5.6-terra': {
    ...rate(2, 2.5, 5, 0.2, 12),
    long: { over: GPT_LONG, ...plain(4, 0.4, 18) },
  },
  'gpt-5.6-luna': {
    ...rate(0.2, 0.25, 0.5, 0.02, 1.2),
    long: { over: GPT_LONG, ...plain(0.4, 0.04, 1.8) },
  },
  'gpt-5.5': { ...plain(5, 0.5, 30), long: { over: GPT_LONG, ...plain(10, 1, 45) } },
  'gpt-5.5-pro': { ...plain(30, 30, 180), long: { over: GPT_LONG, ...plain(60, 60, 270) } },
  'gpt-5.4': { ...plain(2.5, 0.25, 15), long: { over: GPT_LONG, ...plain(5, 0.5, 22.5) } },
  'gpt-5.4-pro': { ...plain(30, 30, 180), long: { over: GPT_LONG, ...plain(60, 60, 270) } },
  'gpt-5.4-mini': plain(0.75, 0.075, 4.5),
  'gpt-5.4-nano': plain(0.2, 0.02, 1.25),
  'gpt-5.3-codex': plain(1.75, 0.175, 14),
  'gpt-5.2': plain(1.75, 0.175, 14),
  'gpt-5.2-pro': plain(21, 21, 168),
  'gpt-5.1': plain(1.25, 0.125, 10),

  'gemini-4-carbon': plain(4, 0.2, 20),
  'gemini-4-neon': plain(3, 0.15, 15),
  'gemini-4-hydrogen': plain(1.5, 0.075, 7.5),
  'gemini-3.8-flash': GEMINI_FLASH,
  'gemini-3.6-flash': GEMINI_FLASH,
  'gemini-3.5-flash-lite': plain(0.3, 0.03, 2.5),
  'gemini-3.1-pro-preview': GEMINI_3_1_PRO,
  'gemini-3.1-pro-preview-customtools': GEMINI_3_1_PRO,
  'gemini-3.1-flash-lite': plain(0.25, 0.025, 1.5),
  'gemini-3-flash-preview': plain(0.5, 0.05, 3),
  'gemini-2.5-flash-lite': plain(0.1, 0.01, 0.4),
};

/**
 * The plain model id behind the names gateways and clouds give it, such as
 * `us.anthropic.claude-opus-4-6-v1:0` or `claude-opus-5-5[1m]`.
 */
export function plainModelId(model: string): string {
  return model
    .toLowerCase()
    .replace(/^.*\//, '')
    .replace(/^(?:[a-z-]+\.)?anthropic\./, '')
    .replace(/\[1m\]$/, '')
    .replace(/-v\d+(?::\d+)?$/, '')
    .replace(/[-@]\d{8}$/, '')
    .replace(/-\d{4}-\d{2}-\d{2}$/, '')
    .replace(/^(claude-(?:opus|sonnet)-4)-0$/, '$1');
}

export interface PriceContext {
  model: string | undefined;
  ts: number | null;
  /** The response ran in Claude's fast mode. */
  fast?: boolean;
}

/** Cost in USD of one model response, or null when its price is not known. */
export function costOf(u: Usage, { model, ts, fast }: PriceContext): number | null {
  const id = model === undefined ? '' : plainModelId(model);
  // Model names come from logs: `constructor` must not find a built-in property.
  const price = Object.hasOwn(PRICES, id) ? PRICES[id] : undefined;
  if (!price) return null;
  if (fast && price.fast === undefined) return null;
  const prompt = u.input + u.cacheRead + u.cacheWrite5m + u.cacheWrite1h;
  let r: Rate = price;
  if (price.before && ts !== null && ts < price.before.time) r = price.before.rate;
  if (price.long && prompt > price.long.over) r = price.long;
  const perMillion =
    u.input * r.input +
    u.output * r.output +
    u.cacheRead * r.cacheRead +
    u.cacheWrite5m * r.cacheWrite5m +
    u.cacheWrite1h * r.cacheWrite1h;
  return (perMillion * (fast ? price.fast! : 1)) / 1_000_000;
}

/**
 * Fill in what one model response cost. Call it once per response: some prices
 * depend on the length of a single prompt, so totals cannot be priced later.
 */
export function priced(usage: Usage, context: PriceContext): Usage {
  const cost = costOf(usage, context);
  return cost === null
    ? { ...usage, costUsd: 0, unpriced: totalTokens(usage) }
    : { ...usage, costUsd: cost, unpriced: 0 };
}
