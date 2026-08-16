type ExchangeRateResponse = {
  date?: string;
  rates?: Record<string, number>;
};

const SUPPORTED_CONVERSION_TARGETS = ["EUR", "USD"] as const;

export type ApproximateCurrencyConversion = {
  currency: (typeof SUPPORTED_CONVERSION_TARGETS)[number];
  amount: number;
  rate: number;
  date?: string | null;
};

export type ChfAccountingConversion = {
  currency: "CHF";
  rate: number;
  date: string | null;
};

export type CurrencyConversion = {
  sourceCurrency: "CHF" | "EUR";
  targetCurrency: "CHF" | "EUR";
  rate: number;
  date: string | null;
};

export function convertWithRate(amount: number, rate: number): number {
  if (!Number.isFinite(amount) || !Number.isFinite(rate)) {
    return 0;
  }

  return Math.round(amount * rate * 100) / 100;
}

export async function getCurrencyConversion(
  sourceCurrency: string,
  targetCurrency: string
): Promise<CurrencyConversion | null> {
  const normalizedSource = sourceCurrency.trim().toUpperCase();
  const normalizedTarget = targetCurrency.trim().toUpperCase();

  if (
    (normalizedSource !== "CHF" && normalizedSource !== "EUR") ||
    (normalizedTarget !== "CHF" && normalizedTarget !== "EUR")
  ) {
    return null;
  }

  if (normalizedSource === normalizedTarget) {
    return {
      sourceCurrency: normalizedSource,
      targetCurrency: normalizedTarget,
      rate: 1,
      date: null,
    };
  }

  try {
    const response = await fetch(
      `https://api.frankfurter.app/latest?from=${normalizedSource}&to=${normalizedTarget}`,
      { next: { revalidate: 60 * 60 * 6 } }
    );

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as ExchangeRateResponse;
    const rate = data.rates?.[normalizedTarget];

    if (!rate || !Number.isFinite(rate)) {
      return null;
    }

    return {
      sourceCurrency: normalizedSource,
      targetCurrency: normalizedTarget,
      rate,
      date: data.date ?? null,
    };
  } catch (error) {
    console.warn(
      `[exchange-rates] Unable to load ${normalizedSource} to ${normalizedTarget} conversion`,
      error
    );
    return null;
  }
}

export async function getApproximateCurrencyConversions(
  amount: number,
  baseCurrency: string
): Promise<ApproximateCurrencyConversion[]> {
  const normalizedBase = baseCurrency.trim().toUpperCase();

  if (!Number.isFinite(amount) || amount <= 0 || normalizedBase !== "CHF") {
    return [];
  }

  try {
    const response = await fetch(
      "https://api.frankfurter.app/latest?from=CHF&to=EUR,USD",
      { next: { revalidate: 60 * 60 * 6 } }
    );

    if (!response.ok) {
      return [];
    }

    const data = (await response.json()) as ExchangeRateResponse;
    return SUPPORTED_CONVERSION_TARGETS.flatMap((currency) => {
      const rate = data.rates?.[currency];
      if (!rate || !Number.isFinite(rate)) {
        return [];
      }

      return [{ currency, rate, amount: amount * rate, date: data.date ?? null }];
    });
  } catch (error) {
    console.warn("[exchange-rates] Unable to load CHF conversion helper", error);
    return [];
  }
}

export async function getChfAccountingConversion(sourceCurrency: string): Promise<ChfAccountingConversion | null> {
  const normalizedSource = sourceCurrency.trim().toUpperCase();

  if (normalizedSource === "CHF") {
    return { currency: "CHF", rate: 1, date: null };
  }

  if (normalizedSource !== "EUR") {
    return null;
  }

  try {
    const response = await fetch("https://api.frankfurter.app/latest?from=EUR&to=CHF", {
      next: { revalidate: 60 * 60 * 6 },
    });

    if (!response.ok) {
      return null;
    }

    const data = (await response.json()) as ExchangeRateResponse;
    const rate = data.rates?.CHF;

    if (!rate || !Number.isFinite(rate)) {
      return null;
    }

    return { currency: "CHF", rate, date: data.date ?? null };
  } catch (error) {
    console.warn("[exchange-rates] Unable to load EUR to CHF accounting rate", error);
    return null;
  }
}
