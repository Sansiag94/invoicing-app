import { isValidEmail } from "@/lib/validation";

export const MAX_ADDITIONAL_INVOICE_RECIPIENTS = 5;

export function parseEmailRecipientList(value: string | null | undefined): string[] {
  if (!value) {
    return [];
  }

  const seen = new Set<string>();
  return value
    .split(/[,;\n\r]+/)
    .map((email) => email.trim().toLowerCase())
    .filter((email) => {
      if (!email || seen.has(email)) {
        return false;
      }

      seen.add(email);
      return true;
    });
}

export function getInvalidEmailRecipients(value: string | null | undefined): string[] {
  return parseEmailRecipientList(value).filter((email) => !isValidEmail(email));
}

export function normalizeAdditionalInvoiceRecipients(
  value: string | null | undefined,
  excludedEmails: Array<string | null | undefined> = []
): string[] {
  const excluded = new Set(
    excludedEmails
      .map((email) => email?.trim().toLowerCase())
      .filter((email): email is string => Boolean(email))
  );

  return parseEmailRecipientList(value).filter((email) => !excluded.has(email));
}

export function serializeEmailRecipientList(recipients: string[]): string | null {
  return recipients.length > 0 ? recipients.join("\n") : null;
}
