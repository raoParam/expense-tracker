import { Types } from 'mongoose';
import { AppError } from '../middleware/errorHandler';
import { Expense, IExpense, IExpenseParticipant } from '../models/Expense';
import { Room } from '../models/Room';
import { Settlement } from '../models/Settlement';
import { PushNotificationService } from './pushNotificationService';

const COOLDOWN_MS = 24 * 60 * 60 * 1000;

function expenseTime(expense: IExpense): number {
  return (expense.confirmedAt ?? expense.createdAt).getTime();
}

async function loadOutstandingParticipants(callerId: string, expenseId: string) {
  if (!Types.ObjectId.isValid(expenseId)) {
    throw new AppError('Invalid expense ID', 400, 'INVALID_EXPENSE_ID');
  }
  const expense = await Expense.findById(expenseId);
  if (!expense) throw new AppError('Expense not found', 404, 'EXPENSE_NOT_FOUND');
  if (expense.payerId !== callerId) {
    throw new AppError('Only the original payer can send payment reminders', 403, 'NOT_EXPENSE_PAYER');
  }
  if (expense.status !== 'confirmed') {
    throw new AppError('Only confirmed expenses can have payment reminders', 409, 'EXPENSE_NOT_CONFIRMED');
  }
  const room = await Room.findById(expense.roomId);
  const activeMembers = new Set(room?.members.filter((member) => member.status === 'active').map((member) => member.userId));
  if (!room || !activeMembers.has(callerId)) {
    throw new AppError('You are not an active member of this room', 403, 'NOT_ROOM_MEMBER');
  }
  if (room.status !== 'active') {
    throw new AppError('Payment reminders are unavailable in archived rooms', 409, 'ROOM_ARCHIVED');
  }

  const candidates = expense.participants.filter((participant) =>
    participant.userId !== callerId && participant.sharePaise > 0 && activeMembers.has(participant.userId)
  );
  if (candidates.length === 0) return { expense, outstanding: candidates };

  const userIds = candidates.map((participant) => participant.userId);
  const [expenses, settlements] = await Promise.all([
    Expense.find({
      roomId: expense.roomId,
      status: 'confirmed',
      $or: [{ payerId: { $in: userIds } }, { 'participants.userId': { $in: userIds } }],
    }),
    Settlement.find({
      roomId: expense.roomId,
      status: 'verified',
      $or: [{ debtorId: { $in: userIds } }, { receiverId: { $in: userIds } }],
    }),
  ]);

  // Settlements have no expense ID. For reminder eligibility, room credits
  // cover the oldest charges first, using the same credits and debits as room accounting.
  const targetTime = expenseTime(expense);
  const targetId = expense._id.toString();
  const credits = new Map(userIds.map((id) => [id, 0]));
  const chargesThroughExpense = new Map(candidates.map((participant) => [participant.userId, participant.sharePaise]));
  for (const entry of expenses) {
    if (credits.has(entry.payerId)) {
      credits.set(entry.payerId, credits.get(entry.payerId)! + entry.amountPaise);
    }
    const time = expenseTime(entry);
    const beforeTarget = time < targetTime || (time === targetTime && entry._id.toString() < targetId);
    if (!beforeTarget) continue;
    for (const participant of entry.participants) {
      const charges = chargesThroughExpense.get(participant.userId);
      if (charges !== undefined) chargesThroughExpense.set(participant.userId, charges + participant.sharePaise);
    }
  }
  for (const settlement of settlements) {
    const credit = credits.get(settlement.debtorId);
    if (credit !== undefined) credits.set(settlement.debtorId, credit + settlement.amountPaise);
    const charges = chargesThroughExpense.get(settlement.receiverId);
    if (charges !== undefined && (settlement.verifiedAt ?? settlement.updatedAt).getTime() < targetTime) {
      chargesThroughExpense.set(settlement.receiverId, charges + settlement.amountPaise);
    }
  }
  return {
    expense,
    outstanding: candidates.filter(({ userId }) => chargesThroughExpense.get(userId)! > credits.get(userId)!),
  };
}

function statusFor(participants: readonly IExpenseParticipant[], now: Date) {
  let eligibleCount = 0;
  let nextAllowed = Infinity;
  for (const { lastPaymentReminderAt } of participants) {
    const availableAt = lastPaymentReminderAt ? lastPaymentReminderAt.getTime() + COOLDOWN_MS : 0;
    if (availableAt <= now.getTime()) eligibleCount += 1;
    else nextAllowed = Math.min(nextAllowed, availableAt);
  }
  return {
    outstandingCount: participants.length,
    eligibleCount,
    nextAllowedAt: Number.isFinite(nextAllowed) ? new Date(nextAllowed).toISOString() : null,
  };
}

export const PaymentReminderService = {
  async getStatus(callerId: string, expenseId: string) {
    const { outstanding } = await loadOutstandingParticipants(callerId, expenseId);
    return statusFor(outstanding, new Date());
  },

  async send(callerId: string, expenseId: string) {
    const { expense, outstanding } = await loadOutstandingParticipants(callerId, expenseId);
    const now = new Date();
    if (!outstanding.length) {
      throw new AppError('No participants have an outstanding obligation for this expense', 409, 'NO_OUTSTANDING_PAYMENT', statusFor(outstanding, now));
    }

    const recipients = new Set(outstanding.map((participant) => participant.userId));
    const cutoff = new Date(now.getTime() - COOLDOWN_MS);
    // The pre-update document identifies exactly which recipient claims this
    // operation won, even when multiple requests update the same expense.
    const previous = await Expense.findOneAndUpdate(
      { _id: expense._id, payerId: callerId, status: 'confirmed' },
      { $set: { 'participants.$[recipient].lastPaymentReminderAt': now } },
      {
        new: false,
        timestamps: false,
        arrayFilters: [{
          'recipient.userId': { $in: [...recipients] },
          'recipient.lastPaymentReminderAt': { $not: { $gt: cutoff } },
        }],
      }
    );
    if (!previous) throw new AppError('This expense is no longer eligible for reminders', 409, 'EXPENSE_NOT_CONFIRMED');
    const previousRecipients = previous.participants.filter(({ userId }) => recipients.has(userId));
    const claimed = new Set(previousRecipients.filter(({ lastPaymentReminderAt }) =>
      !lastPaymentReminderAt || lastPaymentReminderAt <= cutoff
    ).map(({ userId }) => userId));
    if (!claimed.size) {
      throw new AppError('Payment reminders are limited to once every 24 hours', 429, 'PAYMENT_REMINDER_COOLDOWN', statusFor(previousRecipients, now));
    }

    const sentCount = await PushNotificationService.sendNotification({
      recipientIds: [...claimed],
      dedupKeyPrefix: 'payment-reminder:' + expenseId + ':' + now.toISOString(),
      type: 'PAYMENT_REMINDER',
      title: 'Shared expense reminder',
      body: 'Please review your outstanding payment in Spendly.',
      data: { type: 'PAYMENT_REMINDER', roomId: expense.roomId.toString() },
    });
    const currentRecipients = previousRecipients.map((participant) => ({
      userId: participant.userId,
      sharePaise: participant.sharePaise,
      status: participant.status,
      lastPaymentReminderAt: claimed.has(participant.userId) ? now : participant.lastPaymentReminderAt,
    }));
    return { ...statusFor(currentRecipients, now), attemptedCount: claimed.size, sentCount };
  },
};
