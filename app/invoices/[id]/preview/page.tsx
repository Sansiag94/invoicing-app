"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import { ArrowLeft, CalendarClock, Download, FileCheck2, PencilLine, Send } from "lucide-react";
import UpgradeDialog from "@/components/billing/UpgradeDialog";
import { getBillingLimitDetails } from "@/lib/billingClient";
import { authenticatedFetch } from "@/utils/authenticatedFetch";
import { BillingLimitDetails, InvoiceDetails } from "@/lib/types";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import ConfirmDialog from "@/components/ui/confirm-dialog";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/components/ui/toast";

function extractPdfFilename(contentDisposition: string | null): string | null {
  if (!contentDisposition) return null;

  const utf8Match = contentDisposition.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    return decodeURIComponent(utf8Match[1]).replace(/^["']|["']$/g, "");
  }

  const basicMatch = contentDisposition.match(/filename="?([^"]+)"?/i);
  return basicMatch?.[1] ?? null;
}

function toDateInputValue(value: string | Date | null | undefined): string {
  if (!value) return "";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toISOString().slice(0, 10);
}

function getTodayDateInputValue(): string {
  return toDateInputValue(new Date());
}

export default function InvoicePreviewPage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params?.id;
  const [isMobile, setIsMobile] = useState(false);
  const [pdfUrl, setPdfUrl] = useState<string | null>(null);
  const [pdfFilename, setPdfFilename] = useState<string | null>(null);
  const [invoice, setInvoice] = useState<InvoiceDetails | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isIssuing, setIsIssuing] = useState(false);
  const [isSending, setIsSending] = useState(false);
  const [isSchedulingSend, setIsSchedulingSend] = useState(false);
  const [billingLimitDetails, setBillingLimitDetails] = useState<BillingLimitDetails | null>(null);
  const [isOpeningBilling, setIsOpeningBilling] = useState(false);
  const [showIssueConfirmDialog, setShowIssueConfirmDialog] = useState(false);
  const [showScheduleDialog, setShowScheduleDialog] = useState(false);
  const [scheduledSendDate, setScheduledSendDate] = useState("");
  const [successMessage, setSuccessMessage] = useState<string | null>(null);
  const activePdfUrlRef = useRef<string | null>(null);
  const { toast } = useToast();
  const billingReturnPath = id ? `/invoices/${id}/preview` : "/invoices";

  function handleBillingLimitResponse(payload: { code?: string; details?: unknown }): boolean {
    const details = getBillingLimitDetails(payload);
    if (!details) {
      return false;
    }

    setBillingLimitDetails(details);
    return true;
  }

  async function openBillingCheckout() {
    setIsOpeningBilling(true);

    try {
      const response = await authenticatedFetch("/api/billing/checkout", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          returnPath: billingReturnPath,
        }),
      });
      const result = (await response.json()) as { url?: string; error?: string };

      if (!response.ok || !result.url) {
        throw new Error(result.error ?? "Could not open billing checkout");
      }

      window.location.assign(result.url);
    } catch (error) {
      toast({
        title: "Unable to open checkout",
        description: error instanceof Error ? error.message : "Could not open billing checkout",
        variant: "error",
      });
      setIsOpeningBilling(false);
    }
  }

  async function openBillingPortal() {
    setIsOpeningBilling(true);

    try {
      const response = await authenticatedFetch("/api/billing/portal", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          returnPath: billingReturnPath,
        }),
      });
      const result = (await response.json()) as { url?: string; error?: string };

      if (!response.ok || !result.url) {
        throw new Error(result.error ?? "Could not open billing portal");
      }

      window.location.assign(result.url);
    } catch (error) {
      toast({
        title: "Unable to open billing portal",
        description: error instanceof Error ? error.message : "Could not open billing portal",
        variant: "error",
      });
      setIsOpeningBilling(false);
    }
  }

  async function refreshInvoice() {
    if (!id) return;

    const response = await authenticatedFetch(`/api/invoices/${id}`);
    const result = (await response.json().catch(() => null)) as InvoiceDetails | { error?: string } | null;

    if (!response.ok || !result) {
      const errorMessage = result && "error" in result ? result.error : "Failed to refresh invoice";
      throw new Error(errorMessage ?? "Failed to refresh invoice");
    }

    if ("error" in result) {
      throw new Error(result.error ?? "Failed to refresh invoice");
    }

    if (!("id" in result)) {
      throw new Error("Failed to refresh invoice");
    }

    setInvoice(result as InvoiceDetails);
  }

  useEffect(() => {
    if (typeof window === "undefined") {
      return;
    }

    const mediaQuery = window.matchMedia("(max-width: 767px)");
    const updateIsMobile = () => setIsMobile(mediaQuery.matches);

    updateIsMobile();
    mediaQuery.addEventListener("change", updateIsMobile);

    return () => {
      mediaQuery.removeEventListener("change", updateIsMobile);
    };
  }, []);

  useEffect(() => {
    if (!id) return;

    let isActive = true;
    let objectUrl: string | null = null;

    (async () => {
      try {
        setIsLoading(true);
        setLoadError(null);

        const [invoiceResponse, pdfResponse] = await Promise.all([
          authenticatedFetch(`/api/invoices/${id}`),
          authenticatedFetch(`/api/invoices/${id}/pdf`),
        ]);

        if (!invoiceResponse.ok) {
          const result = (await invoiceResponse.json().catch(() => null)) as { error?: string } | null;
          throw new Error(result?.error ?? "Failed to load invoice");
        }

        if (!pdfResponse.ok) {
          const result = (await pdfResponse.json().catch(() => null)) as { error?: string } | null;
          throw new Error(result?.error ?? "Failed to load invoice preview");
        }

        const [invoiceData, blob] = await Promise.all([
          invoiceResponse.json() as Promise<InvoiceDetails>,
          pdfResponse.blob(),
        ]);
        const filename = extractPdfFilename(pdfResponse.headers.get("Content-Disposition"));
        const namedBlob = filename ? new File([blob], filename, { type: "application/pdf" }) : blob;
        objectUrl = URL.createObjectURL(namedBlob);

        if (!isActive) {
          URL.revokeObjectURL(objectUrl);
          return;
        }

        if (activePdfUrlRef.current) {
          URL.revokeObjectURL(activePdfUrlRef.current);
        }
        activePdfUrlRef.current = objectUrl;
        setInvoice(invoiceData);
        setPdfUrl(objectUrl);
        setPdfFilename(filename);
      } catch (error) {
        console.error("Error loading invoice preview:", error);
        if (isActive) {
          setLoadError(error instanceof Error ? error.message : "Failed to load invoice preview");
        }
      } finally {
        if (isActive) {
          setIsLoading(false);
        }
      }
    })();

    return () => {
      isActive = false;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [id]);

  useEffect(() => {
    if (!successMessage) return;

    const timeoutId = window.setTimeout(() => setSuccessMessage(null), 3000);
    return () => window.clearTimeout(timeoutId);
  }, [successMessage]);

  useEffect(() => {
    return () => {
      if (activePdfUrlRef.current) {
        URL.revokeObjectURL(activePdfUrlRef.current);
        activePdfUrlRef.current = null;
      }
    };
  }, []);

  const handleDownloadPdf = () => {
    if (!pdfUrl) {
      return;
    }

    const link = document.createElement("a");
    link.href = pdfUrl;
    link.download = pdfFilename ?? "invoice.pdf";
    document.body.appendChild(link);
    link.click();
    link.remove();
  };

  const handleOpenPdfPreview = () => {
    if (!pdfUrl) {
      return;
    }

    window.location.assign(pdfUrl);
  };

  const sendInvoiceNow = async () => {
    if (!invoice) {
      return;
    }

    try {
      setIsSending(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/send`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        message?: string;
        status?: InvoiceDetails["status"];
        invoiceNumber?: string;
        error?: string;
        code?: string;
        details?: unknown;
      };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to send invoice",
          description: result?.error ?? "Failed to send invoice",
          variant: "error",
        });
        return;
      }

      setInvoice((current) =>
        current
          ? {
              ...current,
              status: result.status ?? (current.status === "paid" ? "paid" : "sent"),
              invoiceNumber: result.invoiceNumber ?? current.invoiceNumber,
            }
          : current
      );
      setSuccessMessage(result?.message ?? "Invoice sent.");
      await refreshInvoice();
    } catch (error) {
      console.error("Error sending invoice:", error);
      toast({
        title: "Failed to send invoice",
        description: "Failed to send invoice",
        variant: "error",
      });
    } finally {
      setIsSending(false);
    }
  };

  const handleSendInvoice = () => {
    if (!invoice) {
      return;
    }

    if (invoice.status === "draft") {
      toast({
        title: "Create final invoice first",
        description: "Drafts need an official invoice number before the final version can be emailed.",
        variant: "error",
      });
      return;
    }

    if (!invoice.client.email?.trim()) {
      toast({
        title: "Client email missing",
        description: "Add an email to this client before sending invoices from the app.",
        variant: "error",
      });
      return;
    }

    void sendInvoiceNow();
  };

  const openScheduleDialog = () => {
    if (!invoice) return;

    if (!invoice.client.email?.trim()) {
      toast({
        title: "Client email missing",
        description: "Add an email to this client before scheduling invoice delivery.",
        variant: "error",
      });
      return;
    }

    setScheduledSendDate(
      invoice.scheduledSendAt ? toDateInputValue(invoice.scheduledSendAt) : getTodayDateInputValue()
    );
    setShowScheduleDialog(true);
  };

  const scheduleInvoiceSend = async () => {
    if (!invoice || !scheduledSendDate) {
      return;
    }

    try {
      setIsSchedulingSend(true);
      const response = await authenticatedFetch(`/api/invoices/${invoice.id}/schedule-send`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({ scheduledSendDate }),
      });
      const result = (await response.json()) as { error?: string; message?: string };

      if (!response.ok) {
        toast({
          title: "Unable to schedule invoice",
          description: result.error ?? "Unable to schedule invoice",
          variant: "error",
        });
        return;
      }

      setShowScheduleDialog(false);
      setSuccessMessage(result.message ?? "Invoice scheduled.");
      await refreshInvoice();
    } catch (error) {
      console.error("Error scheduling invoice:", error);
      toast({
        title: "Unable to schedule invoice",
        description: "Unable to schedule invoice",
        variant: "error",
      });
    } finally {
      setIsSchedulingSend(false);
    }
  };

  const issueInvoiceNow = async () => {
    if (!id) {
      return;
    }

    try {
      setIsIssuing(true);
      const response = await authenticatedFetch(`/api/invoices/${id}/issue`, {
        method: "POST",
      });
      const result = (await response.json()) as {
        message?: string;
        status?: InvoiceDetails["status"];
        invoiceNumber?: string;
        error?: string;
        code?: string;
        details?: unknown;
      };

      if (!response.ok) {
        if (handleBillingLimitResponse(result)) {
          return;
        }

        toast({
          title: "Failed to issue invoice",
          description: result?.error ?? "Failed to issue invoice",
          variant: "error",
        });
        return;
      }

      setSuccessMessage(result?.message ?? "Final invoice created. Next: send it now, schedule it, or download the PDF.");
      window.location.reload();
    } catch (error) {
      console.error("Error issuing invoice:", error);
      toast({
        title: "Failed to issue invoice",
        description: "Failed to issue invoice",
        variant: "error",
      });
    } finally {
      setIsIssuing(false);
    }
  };

  const handleIssueInvoice = () => {
    if (invoice?.status !== "draft") {
      return;
    }

    setShowIssueConfirmDialog(true);
  };

  if (!id) {
    return (
      <Card>
        <CardContent className="pt-6 text-sm text-slate-600">Invoice preview unavailable.</CardContent>
      </Card>
    );
  }

  const isDraft = invoice?.status === "draft";
  const previewTitle = invoice ? (isDraft ? "Draft Preview" : "Invoice Preview") : "Invoice Preview";
  const previewDescription = invoice
    ? isDraft
      ? "Review the draft PDF before creating the final invoice."
      : "Review the final invoice PDF."
    : "Loading invoice preview...";
  const clientEmail = invoice?.client.email?.trim() ?? "";
  const canEmailClient = Boolean(clientEmail);
  const canSendInvoice = Boolean(invoice && !isDraft && invoice.status === "issued" && canEmailClient);
  const canScheduleSend = Boolean(
    invoice && (invoice.status === "draft" || invoice.status === "issued") && canEmailClient
  );
  const deliveryHelpText = !invoice
    ? null
    : isDraft
      ? "Create the final invoice before emailing it to the client."
      : !canEmailClient
        ? "No email is saved for this client. Download the PDF or add an email before sending from the app."
        : invoice.status === "issued"
          ? "Ready to send now or schedule for later."
          : invoice.status === "sent"
            ? "This invoice has already been sent. Use reminders from the invoice page if payment is still pending."
            : null;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/invoices/${id}`}>
              <ArrowLeft className="h-4 w-4" />
              Back to invoice
            </Link>
          </Button>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-3xl font-bold">{previewTitle}</h1>
              {isDraft ? (
                <span className="rounded-full border border-amber-200 bg-amber-50 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-amber-700 dark:border-amber-900/70 dark:bg-amber-950/35 dark:text-amber-200">
                  Draft
                </span>
              ) : null}
            </div>
            <p className="text-sm text-slate-500">{previewDescription}</p>
          </div>
        </div>

        <div className="grid w-full grid-cols-2 gap-2 rounded-xl border border-slate-200 bg-white/90 p-2 shadow-sm dark:border-slate-700 dark:bg-slate-900/90 sm:w-auto sm:grid-cols-2 xl:flex xl:max-w-[900px] xl:flex-wrap xl:items-center xl:justify-end">
          {isDraft ? (
            <Button
              variant="default"
              onClick={handleIssueInvoice}
              disabled={isIssuing || isLoading}
              className="col-span-2 w-full sm:col-span-1 sm:w-auto"
            >
              <FileCheck2 className="h-4 w-4" />
              {isIssuing ? "Creating..." : "Create Final Invoice"}
            </Button>
          ) : null}
          {invoice?.status === "issued" || isDraft ? (
            <Button
              variant="outline"
              onClick={handleSendInvoice}
              disabled={!canSendInvoice || isSending || isIssuing || isLoading}
              title={
                isDraft
                  ? "Create the final invoice before sending it to the client."
                  : !canEmailClient
                    ? "Add a client email before sending from the app."
                    : undefined
              }
              className="w-full sm:w-auto"
            >
              <Send className="h-4 w-4" />
              {isSending ? "Sending..." : "Send Invoice"}
            </Button>
          ) : null}
          {invoice?.status === "issued" || isDraft ? (
            <Button
              variant="outline"
              onClick={openScheduleDialog}
              disabled={!canScheduleSend || isSchedulingSend || isIssuing || isLoading}
              className="w-full sm:w-auto"
            >
              <CalendarClock className="h-4 w-4" />
              {invoice?.scheduledSendAt ? "Reschedule Send" : "Schedule Send"}
            </Button>
          ) : null}
          <Button variant="outline" onClick={handleDownloadPdf} disabled={!pdfUrl || isLoading || isIssuing} className="w-full sm:w-auto">
            <Download className="h-4 w-4" />
            {isDraft ? "Download Draft PDF" : "Download PDF"}
          </Button>
          {isDraft ? (
            <Button
              variant="outline"
              onClick={() => router.push(`/invoices/${id}?mode=edit`)}
              className="w-full sm:w-auto"
            >
              <PencilLine className="h-4 w-4" />
              Edit Draft
            </Button>
          ) : null}
          {deliveryHelpText ? (
            <p className="col-span-2 px-1 text-xs text-slate-500 dark:text-slate-400 xl:basis-full xl:text-right">
              {deliveryHelpText}
            </p>
          ) : null}
        </div>
      </div>

      {successMessage ? (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/80 px-4 py-3 text-sm text-emerald-800 dark:border-emerald-900/70 dark:bg-emerald-950/35 dark:text-emerald-100">
          {successMessage}
        </div>
      ) : null}

      <Card className="overflow-hidden">
        <CardContent className="p-0">
          {loadError ? (
            <div className="px-6 py-8 text-sm text-red-800 dark:text-red-100">{loadError}</div>
          ) : isLoading || !pdfUrl ? (
            <div className="px-6 py-8 text-sm text-slate-600">Loading invoice preview...</div>
          ) : isMobile ? (
            <div className="space-y-4 px-6 py-8">
              <p className="text-sm text-slate-600">
                Open the PDF to inspect the document. Return here to send, schedule, or download from the action bar.
              </p>
              <div className="flex flex-col gap-3">
                <Button onClick={handleOpenPdfPreview}>
                  Open PDF Preview
                </Button>
                <Button variant="outline" onClick={handleDownloadPdf} disabled={isIssuing}>
                  <Download className="h-4 w-4" />
                  {invoice?.status === "draft" ? "Download Draft PDF" : "Download PDF"}
                </Button>
              </div>
            </div>
          ) : (
            <iframe
              title="Invoice PDF preview"
              src={`${pdfUrl}#toolbar=0&navpanes=0&scrollbar=1`}
              className="h-[calc(100vh-12rem)] min-h-[720px] w-full bg-white"
            />
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={showIssueConfirmDialog}
        onOpenChange={setShowIssueConfirmDialog}
        title="Create Final Invoice"
        description={
          <>
            Create the final invoice from draft <strong>{invoice?.invoiceNumber}</strong>?
            This assigns the official invoice number and reloads the preview with the final PDF.
          </>
        }
        confirmLabel="Create Final Invoice"
        isConfirming={isIssuing}
        onConfirm={() => {
          setShowIssueConfirmDialog(false);
          void issueInvoiceNow();
        }}
      />

      <Dialog open={showScheduleDialog} onOpenChange={setShowScheduleDialog}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Schedule Final Send</DialogTitle>
            <DialogDescription>
              Choose when the final invoice should be emailed to the client.
              {invoice?.status === "draft"
                ? " If this is still a draft on that date, Sierra Invoices will create the official invoice first, then send it."
                : " This invoice already has its official number, so only the email delivery is scheduled."}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-2">
            <Label htmlFor="scheduled-send-date">Send final invoice on</Label>
            <Input
              id="scheduled-send-date"
              type="date"
              min={getTodayDateInputValue()}
              value={scheduledSendDate}
              onChange={(event) => setScheduledSendDate(event.target.value)}
            />
            <p className="text-sm text-slate-500 dark:text-slate-400">
              On the selected date, the final invoice will be sent to the client email saved on this invoice.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowScheduleDialog(false)} disabled={isSchedulingSend}>
              Cancel
            </Button>
            <Button onClick={scheduleInvoiceSend} disabled={!scheduledSendDate || isSchedulingSend}>
              {isSchedulingSend ? "Scheduling..." : "Schedule Final Send"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <UpgradeDialog
        open={Boolean(billingLimitDetails)}
        onOpenChange={(open) => {
          if (!open) {
            setBillingLimitDetails(null);
          }
        }}
        details={billingLimitDetails}
        onUpgrade={() => void openBillingCheckout()}
        onManageBilling={billingLimitDetails?.portalAvailable ? () => void openBillingPortal() : undefined}
        isSubmitting={isOpeningBilling}
      />
    </div>
  );
}
