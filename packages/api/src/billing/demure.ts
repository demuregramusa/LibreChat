const DEFAULT_BILLING_URL = 'https://billing.demuregram.com';

export interface BillingLimits {
  burstPerMin: number;
  monthlyQuota: number;
  quotaUnit: string;
}

export interface DemureEntitlement {
  email: string | null;
  planSlug: string;
  planName: string;
  tier: string;
  status: string;
  adsEnabled: boolean;
  adminLifetime: boolean;
  limits: BillingLimits;
}

export interface RateLimitResult {
  allowed: boolean;
  status: number;
  message?: string;
  upgradeUrl?: string;
  remainingBurst?: number;
}

export interface BillingClientConfig {
  baseUrl?: string;
  timeoutMs?: number;
}

export async function getDemureEntitlement(
  email: string,
  app = 'librechat',
  config: BillingClientConfig = {},
): Promise<DemureEntitlement | null> {
  const baseUrl = config.baseUrl ?? DEFAULT_BILLING_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.timeoutMs ?? 1500);
  try {
    const query = new URLSearchParams({ email: email.trim().toLowerCase(), app });
    const response = await fetch(`${baseUrl}/api/entitlements?${query.toString()}`, {
      signal: controller.signal,
    });
    if (!response.ok) {
      return null;
    }
    return (await response.json()) as DemureEntitlement;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function checkDemureRateLimit(
  email: string,
  metric: string,
  options: BillingClientConfig & { app?: string; ip?: string; enforceMonthlyQuota?: boolean } = {},
): Promise<RateLimitResult> {
  const baseUrl = options.baseUrl ?? DEFAULT_BILLING_URL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 1500);
  try {
    const response = await fetch(`${baseUrl}/api/ratelimit/check`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        email: email.trim().toLowerCase(),
        ip: options.ip,
        app: options.app ?? 'librechat',
        metric,
        enforceMonthlyQuota: Boolean(options.enforceMonthlyQuota),
      }),
      signal: controller.signal,
    });
    const payload = (await response.json().catch(() => ({}))) as {
      allowed?: boolean;
      message?: string;
      upgradeUrl?: string;
      remainingBurst?: number;
    };
    if (response.status === 429 || response.status === 402) {
      return {
        allowed: false,
        status: response.status,
        message: payload.message ?? 'Plan rate limit reached.',
        upgradeUrl: payload.upgradeUrl ?? `${baseUrl}/pricing?app=librechat`,
      };
    }
    return {
      allowed: payload.allowed !== false,
      status: response.status,
      remainingBurst: payload.remainingBurst,
    };
  } catch {
    return { allowed: true, status: 200 };
  } finally {
    clearTimeout(timer);
  }
}
