import { describe, expect, it } from "vitest";
import {
  getInvalidEmailRecipients,
  normalizeAdditionalInvoiceRecipients,
  parseEmailRecipientList,
  serializeEmailRecipientList,
} from "@/lib/emailRecipients";

describe("email recipient helpers", () => {
  it("parses comma, semicolon, and newline separated recipients", () => {
    expect(parseEmailRecipientList("A@Example.com, b@example.com\nc@example.com; b@example.com")).toEqual([
      "a@example.com",
      "b@example.com",
      "c@example.com",
    ]);
  });

  it("reports invalid recipient emails", () => {
    expect(getInvalidEmailRecipients("valid@example.com, nope")).toEqual(["nope"]);
  });

  it("removes the primary recipient from additional invoice recipients", () => {
    expect(
      normalizeAdditionalInvoiceRecipients("client@example.com, personal@example.com", ["client@example.com"])
    ).toEqual(["personal@example.com"]);
  });

  it("serializes recipients for storage", () => {
    expect(serializeEmailRecipientList(["one@example.com", "two@example.com"])).toBe(
      "one@example.com\ntwo@example.com"
    );
    expect(serializeEmailRecipientList([])).toBeNull();
  });
});
