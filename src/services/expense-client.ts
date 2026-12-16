import { apiRequest } from './api-client';
import { SplitType } from '../domain/split';

export interface SharedExpenseParticipant {
  userId: string;
  displayName?: string;
  email?: string;
  sharePaise: number;
  status: 'pending' | 'acknowledged' | 'rejected';
  acknowledgedAt?: string;
  rejectedAt?: string;
  rejectionReason?: string;
}

export interface SharedExpense {
  _id: string;
  roomId: string;
  payerId: string;
  title: string;
  description?: string;
  amountPaise: number;
  currency: 'INR';
  splitType: SplitType;
  splitInputs?: any[];
  participants: SharedExpenseParticipant[];
  status: 'pending' | 'confirmed' | 'rejected' | 'cancelled';
  revision: number;
  createdAt: string;
  updatedAt: string;
  confirmedAt?: string;
  cancelledAt?: string;
}

export interface CreateExpensePayload {
  title?: string;
  description?: string;
  amountPaise: number;
  splitType: SplitType;
  participants: {
    userId: string;
    sharePaise?: number;
    percentage?: number;
    quantity?: number;
    unitPricePaise?: number;
  }[];
  idempotencyKey?: string;
}

export interface PaymentReminderStatus {
  outstandingCount: number;
  eligibleCount: number;
  nextAllowedAt: string | null;
}

export interface PaymentReminderResult extends PaymentReminderStatus {
  attemptedCount: number;
  sentCount: number;
}

export interface RoomExpensePage {
  items: SharedExpense[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface ResubmitExpensePayload {
  expectedRevision: number;
  title?: string;
  description?: string;
  amountPaise?: number;
  splitType?: SplitType;
  participants?: {
    userId: string;
    sharePaise?: number;
    percentage?: number;
    quantity?: number;
    unitPricePaise?: number;
  }[];
}

export const ExpenseClientService = {
  /**
   * Create a new shared expense in a room
   */
  async createExpense(roomId: string, payload: CreateExpensePayload): Promise<SharedExpense> {
    const res = await apiRequest<{ message: string; expense: SharedExpense }>(
      `/rooms/${roomId}/expenses`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return res.expense;
  },

  /**
   * List expenses for a room
   */
  async listRoomExpenses(roomId: string, cursor?: string, status?: SharedExpense['status']): Promise<RoomExpensePage> {
    const query = ['limit=10'];
    if (cursor) query.push(`cursor=${encodeURIComponent(cursor)}`);
    if (status) query.push(`status=${encodeURIComponent(status)}`);
    const page = await apiRequest<RoomExpensePage>(`/rooms/${roomId}/expenses?${query.join('&')}`, { method: 'GET' });
    if (!page || !Array.isArray(page.items) || typeof page.hasMore !== 'boolean' ||
        (page.hasMore && (typeof page.nextCursor !== 'string' || !page.nextCursor))) {
      throw new Error('Room expenses are temporarily unavailable. Please try again.');
    }
    return page;
  },

  /**
   * Get expense details by ID
   */
  async getExpenseById(expenseId: string): Promise<SharedExpense> {
    const res = await apiRequest<{ expense: SharedExpense }>(`/expenses/${expenseId}`, {
      method: 'GET',
    });
    return res.expense;
  },

  getPaymentReminderStatus(expenseId: string): Promise<PaymentReminderStatus> {
    return apiRequest<PaymentReminderStatus>(`/expenses/${expenseId}/payment-reminders`, { method: 'GET' });
  },

  remindPendingMembers(expenseId: string): Promise<PaymentReminderResult> {
    return apiRequest<PaymentReminderResult>(`/expenses/${expenseId}/payment-reminders`, { method: 'POST' });
  },

  /**
   * Acknowledge an expense share
   */
  async acknowledgeExpense(expenseId: string, expectedRevision: number): Promise<SharedExpense> {
    const res = await apiRequest<{ message: string; expense: SharedExpense }>(
      `/expenses/${expenseId}/acknowledge`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedRevision }),
      }
    );
    return res.expense;
  },

  /**
   * Reject an expense share with a reason
   */
  async rejectExpense(
    expenseId: string,
    expectedRevision: number,
    reason: string
  ): Promise<SharedExpense> {
    const res = await apiRequest<{ message: string; expense: SharedExpense }>(
      `/expenses/${expenseId}/reject`,
      {
        method: 'POST',
        body: JSON.stringify({ expectedRevision, reason }),
      }
    );
    return res.expense;
  },

  /**
   * Resubmit a rejected/corrected expense (payer only)
   */
  async resubmitExpense(
    expenseId: string,
    payload: ResubmitExpensePayload
  ): Promise<SharedExpense> {
    const res = await apiRequest<{ message: string; expense: SharedExpense }>(
      `/expenses/${expenseId}/resubmit`,
      {
        method: 'POST',
        body: JSON.stringify(payload),
      }
    );
    return res.expense;
  },

  /**
   * Cancel an expense (payer only)
   */
  async cancelExpense(expenseId: string): Promise<SharedExpense> {
    const res = await apiRequest<{ message: string; expense: SharedExpense }>(
      `/expenses/${expenseId}/cancel`,
      {
        method: 'POST',
      }
    );
    return res.expense;
  },
};


/** A fresh instance starts at the first page and isolates in-flight work during refresh. */
export class RoomExpensePagination {
  private cursor?: string;
  private hasMore = true;
  private pending = false;

  constructor(private readonly roomId: string, private readonly status?: SharedExpense['status']) {}

  loadNext(): Promise<RoomExpensePage> | undefined {
    if (this.pending || !this.hasMore) return;
    this.pending = true;
    return ExpenseClientService.listRoomExpenses(this.roomId, this.cursor, this.status)
      .then((page) => {
        this.cursor = page.nextCursor ?? undefined;
        this.hasMore = page.hasMore && this.cursor !== undefined;
        return page;
      })
      .finally(() => { this.pending = false; });
  }
}
