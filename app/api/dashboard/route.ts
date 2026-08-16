import { NextResponse } from "next/server";
import { apiError } from "@/lib/api-response";
import prisma from "@/lib/prisma";
import { getAuthenticatedUser, isAuthenticationError } from "@/lib/auth";
import { ensureBusiness } from "@/lib/ensureBusiness";
import { markOverdueInvoicesForBusiness } from "@/lib/invoiceStatus";
import { getOutstandingInvoiceAmount } from "@/lib/payments";

function getMonthRange(today: Date): { startOfMonth: Date; startOfNextMonth: Date } {
  const startOfMonth = new Date(today.getFullYear(), today.getMonth(), 1);
  const startOfNextMonth = new Date(today.getFullYear(), today.getMonth() + 1, 1);
  return { startOfMonth, startOfNextMonth };
}

const SETTLED_PAYMENT_STATUSES = ["manual_paid", "paid", "succeeded"];
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

function getPaymentReportingAmount(payment: { amount: number; accountingAmount: number | null }): number {
  return typeof payment.accountingAmount === "number" && Number.isFinite(payment.accountingAmount)
    ? payment.accountingAmount
    : payment.amount;
}

export async function GET(request: Request) {
  try {
    const user = await getAuthenticatedUser(request);
    const business = await ensureBusiness(user.id);

    await markOverdueInvoicesForBusiness(business.id);

    const now = new Date();
    const { startOfMonth, startOfNextMonth } = getMonthRange(now);

    const [
      revenueThisMonthRows,
      expensesThisMonthAggregate,
      totalRevenueRows,
      totalExpensesAggregate,
      openInvoiceRows,
      openInvoices,
      unpaidInvoices,
      paidInvoices,
      draftInvoices,
      sentInvoices,
      overdueInvoices,
      clientCount,
      invoiceCount,
    ] = await prisma.$transaction([
      prisma.payment.findMany({
        where: {
          invoice: {
            businessId: business.id,
          },
          status: {
            in: SETTLED_PAYMENT_STATUSES,
          },
          createdAt: {
            gte: startOfMonth,
            lt: startOfNextMonth,
          },
        },
        select: {
          amount: true,
          accountingAmount: true,
        },
      }),
      prisma.expense.aggregate({
        where: {
          businessId: business.id,
          expenseDate: {
            gte: startOfMonth,
            lt: startOfNextMonth,
          },
        },
        _sum: { amount: true },
      }),
      prisma.payment.findMany({
        where: {
          invoice: {
            businessId: business.id,
          },
          status: {
            in: SETTLED_PAYMENT_STATUSES,
          },
        },
        select: {
          amount: true,
          accountingAmount: true,
        },
      }),
      prisma.expense.aggregate({
        where: {
          businessId: business.id,
        },
        _sum: { amount: true },
      }),
      prisma.invoice.findMany({
        where: {
          businessId: business.id,
          status: {
            in: ["draft", "issued", "sent", "overdue"],
          },
        },
        select: {
          status: true,
          totalAmount: true,
          accountingTotalAmount: true,
          payments: {
            select: {
              amount: true,
              accountingAmount: true,
              status: true,
            },
          },
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: {
            in: ["draft", "issued", "sent"],
          },
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: {
            in: ["draft", "issued", "sent", "overdue"],
          },
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: "paid",
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: "draft",
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: "sent",
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
          status: "overdue",
        },
      }),
      prisma.client.count({
        where: {
          businessId: business.id,
        },
      }),
      prisma.invoice.count({
        where: {
          businessId: business.id,
        },
      }),
    ]);

    const recentInvoiceRows = await prisma.invoice.findMany({
      where: {
        businessId: business.id,
      },
      orderBy: [
        { issuedAt: "desc" },
        { createdAt: "desc" },
      ],
      take: 5,
      select: {
        id: true,
        invoiceNumber: true,
        issueDate: true,
        totalAmount: true,
        accountingTotalAmount: true,
        status: true,
        currency: true,
        client: {
          select: {
            companyName: true,
            contactName: true,
            email: true,
          },
        },
      },
    });

    const recentInvoices = recentInvoiceRows.map((invoice) => ({
      id: invoice.id,
      invoiceNumber: invoice.invoiceNumber,
      issueDate: invoice.issueDate,
      totalAmount: invoice.accountingTotalAmount ?? invoice.totalAmount,
      status: invoice.status,
      currency: "CHF",
      clientName:
        invoice.client.companyName?.trim() ||
        invoice.client.contactName?.trim() ||
        invoice.client.email,
    }));
    const prospectRevenue = openInvoiceRows.reduce(
      (sum, invoice) => sum + getOutstandingInvoiceAmount(invoice),
      0
    );
    const overdueAmount = openInvoiceRows
      .filter((invoice) => invoice.status === "overdue")
      .reduce((sum, invoice) => sum + getOutstandingInvoiceAmount(invoice), 0);
    const revenueThisMonth = revenueThisMonthRows.reduce(
      (sum, payment) => sum + getPaymentReportingAmount(payment),
      0
    );
    const totalRevenue = totalRevenueRows.reduce(
      (sum, payment) => sum + getPaymentReportingAmount(payment),
      0
    );
    const expensesThisMonth = expensesThisMonthAggregate._sum.amount ?? 0;
    const totalExpenses = totalExpensesAggregate._sum.amount ?? 0;

    return NextResponse.json({
      currency: "CHF",
      revenueThisMonth,
      expensesThisMonth,
      netProfitThisMonth: revenueThisMonth - expensesThisMonth,
      totalRevenue,
      totalExpenses,
      totalProfit: totalRevenue - totalExpenses,
      prospectRevenue,
      overdueAmount,
      openInvoices,
      unpaidInvoices,
      paidInvoices,
      draftInvoices,
      sentInvoices,
      overdueInvoices,
      clientCount,
      invoiceCount,
      recentInvoices,
    }, { headers: NO_STORE_HEADERS });
  } catch (error) {
    if (isAuthenticationError(error)) {
      return apiError(error.message, 401);
    }

    console.error("Error loading dashboard:", error);
    return apiError("Server error", 500);
  }
}
