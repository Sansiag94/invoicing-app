import type { InvoiceLanguage } from "@/lib/invoiceLanguage";

export type InvoiceStatus = "draft" | "issued" | "sent" | "paid" | "overdue" | "cancelled";
export type InvoiceCurrency = "CHF" | "EUR";
export type DiscountType = "none" | "percentage" | "fixed";
export type AppLanguage = "en" | "de" | "es" | "fr" | "it";
export type InvoiceSenderType = "company" | "owner";
export type BusinessPlanTier = "free" | "pro";
export type UnbilledWorkStatus = "unbilled" | "added_to_draft" | "invoiced";
export type BillingEntitlementSource = "free" | "stripe" | "complimentary";
export type BillingSubscriptionStatus =
  | "inactive"
  | "trialing"
  | "active"
  | "past_due"
  | "canceled"
  | "unpaid"
  | "incomplete"
  | "incomplete_expired"
  | "paused";
export type ExpenseCategory =
  | "software"
  | "office"
  | "travel"
  | "equipment"
  | "tax"
  | "subcontractor"
  | "marketing"
  | "meals"
  | "education"
  | "other";

export interface InvoicePartyData {
  name: string;
  address: string;
  street?: string | null;
  postalCode: string;
  city: string;
  country: string;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  iban?: string | null;
  bic?: string | null;
}

export interface LineItemData {
  id?: string;
  position?: number;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  discountType?: DiscountType;
  discountValue?: number;
  total?: number;
}

export interface ClientSummary {
  id: string;
  companyName: string | null;
  contactName: string | null;
  email: string | null;
  invoiceCcEmails?: string | null;
  sendRemindersToCc?: boolean;
  phone?: string | null;
  address: string;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country: string;
  language: InvoiceLanguage;
  vatNumber: string | null;
  defaultInvoiceMessage?: string | null;
  preferredInvoiceCurrency?: InvoiceCurrency;
}

export interface BusinessSettingsData {
  id: string;
  name: string;
  planTier?: BusinessPlanTier;
  ownerName: string | null;
  invoiceSenderType: InvoiceSenderType;
  invoicePrefix: string;
  invoiceCounter: number;
  nextOfficialInvoiceSequence: number;
  address: string;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country: string;
  currency: InvoiceCurrency;
  vatRegistered: boolean;
  vatNumber: string | null;
  iban: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  bankName?: string | null;
  bic?: string | null;
  logoUrl: string | null;
  stripeCustomerId?: string | null;
  stripeSubscriptionId?: string | null;
  stripeSubscriptionStatus?: BillingSubscriptionStatus | null;
  stripePriceId?: string | null;
  subscriptionCurrentPeriodEnd?: string | null;
  usesPlatformStripe?: boolean;
  stripeAccountId?: string | null;
  stripeChargesEnabled?: boolean;
  stripePayoutsEnabled?: boolean;
  stripeDetailsSubmitted?: boolean;
  acceptsTwintPayments?: boolean;
  twintPhoneNumber?: string | null;
  supportAssistantEnabled?: boolean;
  canManageSupportAssistant?: boolean;
  replyToEmail?: string | null;
  defaultPaymentTermDays?: number;
  defaultInvoiceMessage?: string | null;
  defaultInvoiceAttachmentUrl?: string | null;
  defaultInvoiceAttachmentName?: string | null;
  eurPaymentAccountHolder?: string | null;
  eurPaymentIban?: string | null;
  eurPaymentBic?: string | null;
  revolutLink?: string | null;
  revolutTag?: string | null;
}

export interface InvoiceSummary {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  issuedAt: string | null;
  issueDate: string;
  dueDate: string;
  createdAt: string;
  updatedAt: string;
  currency: InvoiceCurrency;
  subject: string | null;
  reference: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  accountingCurrency?: "CHF";
  accountingExchangeRate?: number | null;
  accountingSubtotal?: number | null;
  accountingTaxAmount?: number | null;
  accountingTotalAmount?: number | null;
  paidAmount?: number;
  amountDue?: number;
  notes: string | null;
  paymentNote: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  discountType: DiscountType;
  discountValue: number;
  publicToken: string | null;
  scheduledSendAt: string | null;
  scheduledSendFailure: string | null;
}

export interface InvoicePaymentRecord {
  id: string;
  provider: string;
  amount: number;
  currency: string;
  accountingCurrency?: "CHF";
  accountingExchangeRate?: number | null;
  accountingAmount?: number | null;
  status: string;
  reference: string | null;
  note: string | null;
  paidAt: string | null;
  createdAt: string;
}

export interface InvoiceEventRecord {
  id: string;
  type: string;
  actor: string | null;
  details: string | null;
  createdAt: string;
}

export interface InvoiceAttachmentRecord {
  id: string;
  invoiceId: string;
  businessId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  storageBucket: string;
  storagePath: string;
  createdAt: string;
}

export interface InvoiceDetails extends InvoiceSummary {
  client: ClientSummary;
  lineItems: LineItemData[];
  business: BusinessSettingsData;
  payments: InvoicePaymentRecord[];
  events: InvoiceEventRecord[];
  attachments: InvoiceAttachmentRecord[];
}

export interface ClientDetails extends ClientSummary {
  invoices: InvoiceSummary[];
  unbilledWorkItems?: UnbilledWorkItemRecord[];
}

export interface DashboardRecentInvoice {
  id: string;
  invoiceNumber: string;
  clientName: string;
  issueDate: string;
  totalAmount: number;
  status: InvoiceStatus;
  currency: InvoiceCurrency;
}

export interface DashboardOverview {
  currency: InvoiceCurrency;
  revenueThisMonth: number;
  expensesThisMonth: number;
  netProfitThisMonth: number;
  totalRevenue: number;
  totalExpenses: number;
  totalProfit: number;
  prospectRevenue: number;
  overdueAmount: number;
  openInvoices: number;
  unpaidInvoices: number;
  paidInvoices: number;
  draftInvoices: number;
  sentInvoices: number;
  overdueInvoices: number;
  clientCount: number;
  invoiceCount: number;
  recentInvoices: DashboardRecentInvoice[];
}

export interface WorkspaceNotification {
  id: string;
  title: string;
  subtitle: string;
  href: string;
  priority: number;
}

export interface ExpenseRecord {
  id: string;
  vendor: string | null;
  description: string;
  category: ExpenseCategory;
  otherCategoryName: string | null;
  amount: number;
  currency: InvoiceCurrency;
  expenseDate: string;
  notes: string | null;
  receiptUrl: string | null;
  isRecurring: boolean;
  taxDeductible: boolean;
  vatReclaimable: boolean;
  vatAmount: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface PortfolioItemRecord {
  id: string;
  businessId: string;
  name: string;
  description: string;
  unitPrice: number;
  defaultQuantity: number;
  taxRate: number;
  active: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface UnbilledWorkItemRecord {
  id: string;
  businessId: string;
  clientId: string;
  invoiceId: string | null;
  serviceDate: string;
  description: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  notes: string | null;
  status: UnbilledWorkStatus;
  createdAt: string;
  updatedAt: string;
  invoice?: {
    id: string;
    invoiceNumber: string;
    status: InvoiceStatus;
  } | null;
}

export interface ExpensesOverview {
  currency: InvoiceCurrency;
  thisMonthTotal: number;
  last30DaysTotal: number;
  yearToDateTotal: number;
  totalExpenses: number;
  deductibleTotal: number;
  reclaimableVatTotal: number;
  recurringMonthlyTotal: number;
  recentExpenses: ExpenseRecord[];
}

export interface ExpensesPageData {
  overview: ExpensesOverview;
  expenses: ExpenseRecord[];
}

export interface AnalyticsSeriesPoint {
  label: string;
  billed: number;
  invoiceCount: number;
  revenue: number;
  expenses: number;
  profit: number;
}

export interface AnalyticsClientBreakdown {
  clientId: string;
  clientName: string;
  revenue: number;
  invoiceCount: number;
}

export interface AnalyticsExpenseBreakdown {
  category: ExpenseCategory;
  otherCategoryName: string | null;
  amount: number;
}

export interface AnalyticsMonthProgress {
  issuedAmount: number;
  issuedCount: number;
  collectedAmount: number;
  openAmount: number;
  overdueAmount: number;
}

export interface AnalyticsLargestInvoice {
  invoiceId: string;
  invoiceNumber: string;
  clientName: string;
  issueDate: string;
  amount: number;
}

export interface AnalyticsOverview {
  currency: InvoiceCurrency;
  dateRange: {
    startDate: string;
    endDate: string;
  };
  revenueThisMonth: number;
  expensesThisMonth: number;
  netProfitThisMonth: number;
  totalRevenue: number;
  totalExpenses: number;
  totalProfit: number;
  prospectRevenue: number;
  overdueAmount: number;
  paidInvoices: number;
  unpaidInvoices: number;
  averageDaysToPay: number | null;
  averagePaidInvoiceValue: number;
  monthProgress: AnalyticsMonthProgress;
  monthlySeries: AnalyticsSeriesPoint[];
  topClients: AnalyticsClientBreakdown[];
  expenseBreakdown: AnalyticsExpenseBreakdown[];
  largestInvoice: AnalyticsLargestInvoice | null;
  monthlyReports: MonthlyReportRecord[];
}

export interface MonthlyReportRecord {
  id: string;
  month: string;
  currency: InvoiceCurrency;
  metrics: MonthlyReportMetrics;
  emailStatus: string;
  emailSentAt: string | null;
  generatedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface MonthlyReportMetrics {
  revenue: number;
  expenses: number;
  profit: number;
  issuedAmount: number;
  issuedCount: number;
  collectedAmount: number;
  openAmount: number;
  overdueAmount: number;
  paidInvoices: number;
  unpaidInvoices: number;
  averageDaysToPay: number | null;
  averagePaidInvoiceValue: number;
  topClients: AnalyticsClientBreakdown[];
  expenseBreakdown: AnalyticsExpenseBreakdown[];
}

export interface BillingStatus {
  planTier: BusinessPlanTier;
  stripeSubscriptionStatus: BillingSubscriptionStatus;
  entitlementSource: BillingEntitlementSource;
  isComplimentaryPro: boolean;
  hasUnlimitedInvoices: boolean;
  monthlyIssuedInvoices: number;
  monthlyInvoiceLimit: number | null;
  remainingInvoices: number | null;
  canIssueInvoice: boolean;
  usagePeriodStart: string;
  usagePeriodEndExclusive: string;
  subscriptionCurrentPeriodEnd: string | null;
  currency: "CHF";
  proPriceMonthlyChf: number;
  checkoutUrl: string;
  checkoutAvailable: boolean;
  portalUrl: string;
  portalAvailable: boolean;
  supportEmail: string;
  onboardingPriceChf: number;
  onboardingEmail: string;
}

export interface BillingLimitDetails extends BillingStatus {
  reason: "invoice_limit_reached";
}

export interface ClientImportError {
  rowNumber: number;
  type: "duplicate" | "invalid";
  message: string;
  email: string | null;
}

export interface ClientImportResult {
  createdCount: number;
  skippedDuplicateCount: number;
  invalidRowCount: number;
  errors: ClientImportError[];
}

export interface InvoiceLineItemModel {
  position: number;
  description: string;
  quantity: number;
  unit_price: number;
  line_total: number;
}

export interface InvoiceModel {
  id: string;
  invoice_number: string;
  invoice_date: string;
  due_date: string;
  currency: InvoiceCurrency;
  seller: InvoicePartyData;
  client: InvoicePartyData;
  line_items: InvoiceLineItemModel[];
  subtotal: number;
  discount_amount?: number;
  total_amount_due: number;
  invoice_title?: string | null;
  optional_message?: string | null;
  reference_number?: string | null;
  additional_information?: string | null;
}

export interface SwissQRBillPayloadData {
  payload: string;
  account: string;
  referenceType: "NON" | "QRR" | "SCOR";
  reference: string | null;
  additionalInformation: string;
  qrRects: Array<{
    x: number;
    y: number;
    width: number;
    height: number;
    fill: string;
  }>;
}

export interface PublicInvoiceClientData {
  companyName: string | null;
  contactName: string | null;
  email: string | null;
  phone?: string | null;
  address: string;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country: string;
  language: InvoiceLanguage;
  vatNumber: string | null;
}

export interface PublicInvoiceBusinessData {
  name: string;
  ownerName: string | null;
  invoiceSenderType: InvoiceSenderType;
  logoUrl: string | null;
  address: string;
  street?: string | null;
  postalCode?: string | null;
  city?: string | null;
  country: string;
  vatRegistered: boolean;
  vatNumber: string | null;
  currency: InvoiceCurrency;
  iban: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  bankName?: string | null;
  bic?: string | null;
  eurPaymentAccountHolder?: string | null;
  eurPaymentIban?: string | null;
  eurPaymentBic?: string | null;
  revolutLink?: string | null;
  revolutTag?: string | null;
}

export interface PublicInvoiceDetails {
  id: string;
  invoiceNumber: string;
  status: InvoiceStatus;
  issueDate: string;
  dueDate: string;
  currency: InvoiceCurrency;
  subject: string | null;
  reference: string | null;
  subtotal: number;
  taxAmount: number;
  totalAmount: number;
  notes: string | null;
  paymentNote: string | null;
  cancellationReason: string | null;
  cancelledAt: string | null;
  discountType: DiscountType;
  discountValue: number;
  publicToken: string | null;
  lineItems: LineItemData[];
  client: PublicInvoiceClientData;
  business: PublicInvoiceBusinessData;
  cardPaymentAvailable: boolean;
  paidAmount: number;
  amountDue: number;
  accountingCurrency?: "CHF";
  accountingExchangeRate?: number | null;
  accountingTotalAmount?: number | null;
  approximateConversions?: Array<{
    currency: "EUR" | "USD";
    amount: number;
    rate: number;
  }>;
  qrBill: SwissQRBillPayloadData | null;
  sepaPayment?: {
    payload: string;
    accountHolder: string;
    iban: string;
    bic: string | null;
    amount: number;
    reference: string;
    qrRects: Array<{
      x: number;
      y: number;
      width: number;
      height: number;
      fill: string;
    }>;
  } | null;
}
