import { FilterQuery, Types } from 'mongoose';
import { Expense, IExpense } from '../src/models/Expense';
import { Room } from '../src/models/Room';
import { ExpenseService } from '../src/services/expenseService';

const roomId = new Types.ObjectId();
const otherRoom = new Types.ObjectId();
const member = 'member';
const createdAt = new Date('2026-12-01T00:00:00Z');
function expense(number: number, room = roomId, status = 'confirmed', date = createdAt) {
  return { _id: new Types.ObjectId(number.toString(16).padStart(24, '0')), roomId: room, status, createdAt: date };
}

describe('room expense cursor', () => {
  afterEach(() => jest.restoreAllMocks());

  test('returns ten per page with stable ties, status and room isolation, even after a new insert', async () => {
    jest.spyOn(Room, 'findById').mockResolvedValue({ _id: roomId, members: [{ userId: member }] });
    const records = Array.from({ length: 21 }, (_, index) => expense(index + 1));
    records.push(expense(26, otherRoom), expense(27, roomId, 'pending'));
    const sort = jest.fn().mockReturnThis();
    const limit = jest.fn();
    jest.spyOn(Expense, 'find').mockImplementation((query?: FilterQuery<IExpense>) => {
      limit.mockImplementation((size: number) => records.filter((record) => {
        if (!record.roomId.equals(query!.roomId) || record.status !== query!.status) return false;
        if (!query!.$or) return true;
        const [earlier, tie] = query!.$or;
        return record.createdAt < earlier.createdAt.$lt ||
          (record.createdAt.getTime() === tie.createdAt.getTime() && record._id.toString() < tie._id.$lt.toString());
      }).sort((left, right) => right.createdAt.getTime() - left.createdAt.getTime() ||
        right._id.toString().localeCompare(left._id.toString())).slice(0, size));
      return { sort, limit } as never;
    });

    const first = await ExpenseService.getRoomExpensePage(member, roomId.toString(), 10, undefined, 'confirmed');
    records.push(expense(28, roomId, 'confirmed', new Date('2026-12-02T00:00:00Z')));
    const second = await ExpenseService.getRoomExpensePage(member, roomId.toString(), 10, first.nextCursor!, 'confirmed');
    const last = await ExpenseService.getRoomExpensePage(member, roomId.toString(), 10, second.nextCursor!, 'confirmed');
    expect(first.items).toHaveLength(10);
    expect(second.items).toHaveLength(10);
    expect(last).toMatchObject({ hasMore: false, nextCursor: null });
    expect([...first.items, ...second.items, ...last.items].map((item) => item._id.toString())).toEqual(
      records.slice(0, 21).reverse().map((record) => record._id.toString())
    );
    expect(sort).toHaveBeenCalledWith({ createdAt: -1, _id: -1 });
    expect(limit).toHaveBeenCalledWith(11);
  });

  test('rejects nonmembers before querying expenses', async () => {
    jest.spyOn(Room, 'findById').mockResolvedValue({ _id: roomId, members: [] });
    const find = jest.spyOn(Expense, 'find');
    await expect(ExpenseService.getRoomExpensePage(member, roomId.toString(), 10)).rejects.toMatchObject({
      code: 'NOT_ROOM_MEMBER',
    });
    expect(find).not.toHaveBeenCalled();
  });
});
