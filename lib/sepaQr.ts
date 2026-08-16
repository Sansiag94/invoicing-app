import qrcode from "qrcode-generator";

export type SepaQrRect = {
  x: number;
  y: number;
  width: number;
  height: number;
  fill: string;
};

export type SepaPaymentInput = {
  accountHolder: string | null | undefined;
  iban: string | null | undefined;
  bic?: string | null | undefined;
  amount: number;
  reference: string;
  message?: string | null | undefined;
};

export type SepaPaymentPayload = {
  payload: string;
  accountHolder: string;
  iban: string;
  bic: string | null;
  amount: number;
  reference: string;
  qrRects: SepaQrRect[];
};

function cleanEpcLine(value: string | null | undefined, maxLength: number): string {
  return (value ?? "")
    .replace(/\r?\n/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function normalizeIbanForSepa(value: string | null | undefined): string {
  return (value ?? "").replace(/\s/g, "").toUpperCase();
}

function formatEurAmount(value: number): string {
  return `EUR${Math.max(0, value).toFixed(2)}`;
}

export function buildSepaCreditTransferPayload(input: SepaPaymentInput): string {
  const accountHolder = cleanEpcLine(input.accountHolder, 70);
  const iban = normalizeIbanForSepa(input.iban);
  const bic = cleanEpcLine(input.bic, 11).toUpperCase();
  const reference = cleanEpcLine(input.reference, 140);
  const message = cleanEpcLine(input.message, 140);

  return [
    "BCD",
    "002",
    "1",
    "SCT",
    bic,
    accountHolder,
    iban,
    formatEurAmount(input.amount),
    "",
    reference,
    message,
  ].join("\n");
}

export function generateSepaQrRects(payload: string, size = 46): SepaQrRect[] {
  const qr = qrcode(0, "M");
  qr.addData(payload);
  qr.make();

  const moduleCount = qr.getModuleCount();
  const moduleSize = size / moduleCount;
  const rects: SepaQrRect[] = [];

  for (let row = 0; row < moduleCount; row += 1) {
    for (let col = 0; col < moduleCount; col += 1) {
      if (!qr.isDark(row, col)) continue;
      rects.push({
        x: col * moduleSize,
        y: row * moduleSize,
        width: moduleSize,
        height: moduleSize,
        fill: "#020617",
      });
    }
  }

  return rects;
}

export function buildSepaPaymentPayload(input: SepaPaymentInput): SepaPaymentPayload | null {
  const accountHolder = cleanEpcLine(input.accountHolder, 70);
  const iban = normalizeIbanForSepa(input.iban);
  const bic = cleanEpcLine(input.bic, 11).toUpperCase() || null;
  const reference = cleanEpcLine(input.reference, 140);

  if (!accountHolder || !iban || !Number.isFinite(input.amount) || input.amount <= 0) {
    return null;
  }

  const payload = buildSepaCreditTransferPayload({
    ...input,
    accountHolder,
    iban,
    bic,
    reference,
  });

  return {
    payload,
    accountHolder,
    iban,
    bic,
    amount: Math.round(input.amount * 100) / 100,
    reference,
    qrRects: generateSepaQrRects(payload),
  };
}
