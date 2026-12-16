import { Types } from 'mongoose';
import { Expense, IExpense, IExpenseParticipant } from '../src/models/Expense';
import { Room } from '../src/models/Room';
import { Settlement } from '../src/models/Settlement';
import { PaymentReminderService } from '../src/services/paymentReminderService';
import { PushNotificationService } from '../src/services/pushNotificationService';

const payer = 'payer';
const debtor = 'debtor';
const settled = 'settled';
const partial = 'partial';
const removed = 'removed';
const now = new Date('2026-12-16T12:00:00.000Z');
const expenseId = new Types.ObjectId();
const roomId = new Types.ObjectId();
const confirmedAt = new Date('2026-12-10T12:00:00.000Z');

function participant(userId: string, sharePaise = 100) {
  return { userId, sharePaise, status: 'acknowledged' as const };
}

describe('payment reminders', () => {
  let target: IExpense;
  let sendPush: jest.SpyInstance;

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(now);
    target = {
      _id: expenseId, roomId, payerId: payer, status: 'confirmed', confirmedAt,
      participants: [participant(payer), participant(debtor), participant(settled), participant(partial),
        participant('zero', 0), participant(removed)],
      amountPaise: 500,
    } as IExpense;
    const latest = {
      ...target, _id: new Types.ObjectId(), confirmedAt: new Date('2026-12-15T12:00:00.000Z'),
      participants: [participant(payer), participant(settled)], amountPaise: 200,
    };
    jest.spyOn(Expense, 'findById').mockResolvedValue(target);
    jest.spyOn(Expense, 'find').mockResolvedValue([target, latest]);
    jest.spyOn(Room, 'findById').mockResolvedValue({
      status: 'active',
      members: target.participants.map(({ userId }) => ({ userId, status: userId === removed ? 'removed' : 'active' })),
    });
    jest.spyOn(Settlement, 'find').mockResolvedValue([
      { debtorId: settled, receiverId: 'other-creditor', amountPaise: 100 },
      { debtorId: partial, receiverId: payer, amountPaise: 40 },
    ]);
    sendPush = jest.spyOn(PushNotificationService, 'sendNotification').mockImplementation(async ({ recipientIds }) => recipientIds.length);

    const claim = jest.fn((_query, update, options) => {
      const previous = { ...target, participants: target.participants.map((member) => ({ ...member })) };
      const [filter] = options.arrayFilters;
      const recipientIds: string[] = filter['recipient.userId'].$in;
      const cutoff: Date = filter['recipient.lastPaymentReminderAt'].$not.$gt;
      const timestamp: Date = update.$set['participants.$[recipient].lastPaymentReminderAt'];
      target.participants.forEach((member: IExpenseParticipant) => {
        if (recipientIds.includes(member.userId) &&
            (!member.lastPaymentReminderAt || member.lastPaymentReminderAt <= cutoff)) {
          member.lastPaymentReminderAt = timestamp;
        }
      });
      return Promise.resolve(previous);
    });
    jest.spyOn(Expense, 'findOneAndUpdate').mockImplementation(claim as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  test('the payer can notify acknowledged participants with outstanding shares, including partial payments', async () => {
    const status = await PaymentReminderService.getStatus(payer, expenseId.toString());
    expect(status).toEqual({ eligibleCount: 2, outstandingCount: 2, nextAllowedAt: null });
    const result = await PaymentReminderService.send(payer, expenseId.toString());
    expect(result).toMatchObject({ attemptedCount: 2, sentCount: 2, nextAllowedAt: '2026-12-17T12:00:00.000Z' });
    expect(sendPush).toHaveBeenCalledWith(expect.objectContaining({
      recipientIds: [debtor, partial], data: { type: 'PAYMENT_REMINDER', roomId: roomId.toString() },
    }));
    expect(Settlement.find).toHaveBeenCalledWith(expect.objectContaining({ roomId, status: 'verified' }));
    expect(Expense.findOneAndUpdate).toHaveBeenCalledWith(
      { _id: expenseId, payerId: payer, status: 'confirmed' },
      { $set: { 'participants.$[recipient].lastPaymentReminderAt': now } },
      expect.objectContaining({ new: false, timestamps: false, arrayFilters: expect.any(Array) }),
    );
  });

  test('a participant who paid their old share to a different creditor is excluded even when they owe on a newer expense', async () => {
    await PaymentReminderService.send(payer, expenseId.toString());
    expect(sendPush.mock.calls[0][0].recipientIds).not.toContain(settled);
  });

  test('rejects anyone other than the original payer', async () => {
    await expect(PaymentReminderService.send(debtor, expenseId.toString())).rejects.toMatchObject({
      statusCode: 403, code: 'NOT_EXPENSE_PAYER',
    });
    expect(Expense.findOneAndUpdate).not.toHaveBeenCalled();
    expect(sendPush).not.toHaveBeenCalled();
  });

  test.each(['pending', 'rejected', 'cancelled'] as const)('rejects %s expenses', async (status) => {
    target.status = status;
    await expect(PaymentReminderService.send(payer, expenseId.toString())).rejects.toMatchObject({
      code: 'EXPENSE_NOT_CONFIRMED',
    });
    expect(sendPush).not.toHaveBeenCalled();
  });

  test('rejects a second reminder until exactly 24 hours have elapsed', async () => {
    await PaymentReminderService.send(payer, expenseId.toString());
    const cooldown = { statusCode: 429, code: 'PAYMENT_REMINDER_COOLDOWN' };
    await expect(PaymentReminderService.send(payer, expenseId.toString())).rejects.toMatchObject(cooldown);
    jest.setSystemTime(new Date('2026-12-17T11:59:59.999Z'));
    await expect(PaymentReminderService.send(payer, expenseId.toString())).rejects.toMatchObject(cooldown);
    jest.setSystemTime(new Date('2026-12-17T12:00:00.000Z'));
    await expect(PaymentReminderService.send(payer, expenseId.toString())).resolves.toMatchObject({ sentCount: 2 });
    expect(sendPush).toHaveBeenCalledTimes(2);
  });

  test('Mongoose sends the timestamp claim as a single filtered array update', async () => {
    jest.mocked(Expense.findOneAndUpdate).mockRestore();
    const mongoUpdate = jest.spyOn(Expense.collection, 'findOneAndUpdate').mockResolvedValue(target as never);
    await PaymentReminderService.send(payer, expenseId.toString());
    expect(mongoUpdate).toHaveBeenCalledWith(
      { _id: expenseId, payerId: payer, status: 'confirmed' },
      { $set: { 'participants.$[recipient].lastPaymentReminderAt': now } },
      expect.objectContaining({
        returnDocument: 'before',
        arrayFilters: [{
          'recipient.userId': { $in: [debtor, partial] },
          'recipient.lastPaymentReminderAt': { $not: { $gt: new Date('2026-12-15T12:00:00.000Z') } },
        }],
      }),
    );
  });

  test('only the winning concurrent request dispatches', async () => {
    const send = () => PaymentReminderService.send(payer, expenseId.toString());
    const results = await Promise.allSettled([send(), send(), send()]);
    expect(results.filter((result) => result.status === 'fulfilled')).toHaveLength(1);
    for (const result of results) {
      if (result.status === 'rejected') expect(result.reason).toMatchObject({ statusCode: 429 });
    }
    expect(sendPush).toHaveBeenCalledTimes(1);
  });

  test('enforces cooldowns independently for each recipient', async () => {
    target.participants.find(({ userId }) => userId === debtor)!.lastPaymentReminderAt = new Date('2026-12-15T18:00:00Z');
    const result = await PaymentReminderService.send(payer, expenseId.toString());
    expect(result).toMatchObject({ sentCount: 1, nextAllowedAt: '2026-12-16T18:00:00.000Z' });
    expect(sendPush).toHaveBeenCalledWith(expect.objectContaining({ recipientIds: [partial] }));
    jest.setSystemTime(new Date('2026-12-16T18:00:00Z'));
    await PaymentReminderService.send(payer, expenseId.toString());
    expect(sendPush).toHaveBeenLastCalledWith(expect.objectContaining({ recipientIds: [debtor] }));
  });

  test('an unsuccessful push attempt still keeps the reservation to prevent ambiguous duplicate sends', async () => {
    sendPush.mockResolvedValueOnce(0);
    await expect(PaymentReminderService.send(payer, expenseId.toString())).resolves.toMatchObject({
      attemptedCount: 2, sentCount: 0,
    });
    await expect(PaymentReminderService.send(payer, expenseId.toString())).rejects.toMatchObject({ statusCode: 429 });
    expect(sendPush).toHaveBeenCalledTimes(1);
  });
});
