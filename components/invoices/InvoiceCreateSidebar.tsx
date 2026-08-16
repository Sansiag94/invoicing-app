"use client";

import { Building2, CalendarDays, FileText } from "lucide-react";
import { getInvoiceLanguageLabel } from "@/lib/invoiceLanguage";
import { ClientSummary, InvoiceCurrency } from "@/lib/types";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";

type InvoiceCreateSidebarProps = {
  client: ClientSummary | null;
  issueDate: string;
  dueDate: string;
  currency: InvoiceCurrency;
  targetCurrency?: InvoiceCurrency;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  grossSubtotal?: number;
  discountAmount?: number;
  vatLabel: string;
};

export default function InvoiceCreateSidebar({
  client,
  issueDate,
  dueDate,
  currency,
  targetCurrency,
  subtotal,
  taxAmount,
  totalAmount,
  grossSubtotal,
  discountAmount = 0,
  vatLabel,
}: InvoiceCreateSidebarProps) {
  return (
    <div className="space-y-4 xl:sticky xl:top-24 xl:self-start">
      <Card className="border-slate-200 shadow-none">
        <CardHeader>
          <CardTitle className="text-base">Quick Summary</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4 text-sm">
          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-slate-500">
              <Building2 className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-wide">Client</span>
            </div>
            {client ? (
              <div className="space-y-1 text-slate-700">
                <p className="font-medium text-slate-900">
                  {client.companyName || client.contactName || client.email || "Client"}
                </p>
                {client.contactName && client.companyName ? <p>{client.contactName}</p> : null}
                {client.email ? <p>{client.email}</p> : null}
                {!client.email ? (
                  <p className="text-xs leading-5 text-amber-700">
                    No email added. You can download or print this invoice, but email sending and reminders are disabled.
                  </p>
                ) : null}
                {client.phone ? <p>{client.phone}</p> : null}
                <p>{client.country}</p>
                <p>Invoice language: {getInvoiceLanguageLabel(client.language)}</p>
              </div>
            ) : (
              <p className="text-slate-500">Select a client to see billing details.</p>
            )}
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-slate-500">
              <CalendarDays className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-wide">Schedule</span>
            </div>
            <div className="space-y-1 text-slate-700">
              <p>Issue date: {issueDate || "-"}</p>
              <p>Due date: {dueDate || "-"}</p>
            </div>
          </div>

          <div className="space-y-2 rounded-lg border border-slate-200 bg-white p-4 dark:bg-slate-900">
            <div className="flex items-center gap-2 text-slate-500">
              <FileText className="h-4 w-4" />
              <span className="text-xs font-semibold uppercase tracking-wide">
                {targetCurrency ? "Totals before conversion" : "Totals"}
              </span>
            </div>
            {targetCurrency ? (
              <p className="text-xs leading-5 text-slate-500">
                You enter prices in {currency}. The final invoice will be converted to {targetCurrency}.
              </p>
            ) : null}
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3 dark:bg-slate-950/60">
              <div className="mb-2 flex items-center justify-between text-slate-600">
                <span>Subtotal</span>
                <span>
                  {currency} {(discountAmount > 0 && grossSubtotal !== undefined ? grossSubtotal : subtotal).toFixed(2)}
                </span>
              </div>
              {discountAmount > 0 ? (
                <div className="mb-2 flex items-center justify-between text-slate-600">
                  <span>Discount</span>
                  <span>
                    - {currency} {discountAmount.toFixed(2)}
                  </span>
                </div>
              ) : null}
              {discountAmount > 0 && grossSubtotal !== undefined ? (
                <div className="mb-2 flex items-center justify-between text-slate-600">
                  <span>After discount</span>
                  <span>
                    {currency} {subtotal.toFixed(2)}
                  </span>
                </div>
              ) : null}
              <div className="mb-2 flex items-center justify-between text-slate-600">
                <span>{vatLabel}</span>
                <span>
                  {currency} {taxAmount.toFixed(2)}
                </span>
              </div>
              <div className="flex items-center justify-between border-t border-slate-200 pt-2 font-semibold text-slate-900">
                <span>Total</span>
                <span>
                  {currency} {totalAmount.toFixed(2)}
                </span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}
