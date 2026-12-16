import { Children, ReactElement } from 'react';
import { AmountText } from '../src/components/AmountText';
import { CategoryBadge } from '../src/components/CategoryBadge';
import { ExpenseRow } from '../src/components/ExpenseRow';
import { applyColorTheme, colors } from '../src/theme/colors';
import { formatINR } from '../src/domain/money';

const longCategory = 'Household services and other recurring living expenses';
const longDate = 'Wednesday, 30 September 2026 at 11:59 PM';
const amountPaise = 9_999_999_999;

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('../src/constants/categories', () => ({
  getCategoryById: () => ({ name: longCategory, color: '#8060ff', icon: 'receipt' }),
}));

type LayoutElement = ReactElement<{
  children?: React.ReactNode;
  style?: Record<string, unknown> | Record<string, unknown>[];
  numberOfLines?: number;
  adjustsFontSizeToFit?: boolean;
}>;

function children(element: LayoutElement): LayoutElement[] {
  return Children.toArray(element.props.children) as LayoutElement[];
}

function style(element: LayoutElement) {
  return Object.assign({}, ...[element.props.style].flat());
}

describe('Home dashboard row layout', () => {
  afterEach(() => applyColorTheme('light'));

  test.each(['light', 'dark'] as const)('keeps category and date separate from a large amount in %s mode', (theme) => {
    applyColorTheme(theme);
    const expense = {
      id: 'expense',
      userId: 'user',
      title: 'A long title for the monthly household expense',
      description: 'A note',
      amountPaise,
      categoryId: 'category',
      expenseDate: longDate,
      createdAt: '',
      updatedAt: '',
    };
    const row = ExpenseRow({ expense, onPress: jest.fn() });
    const [icon, details, amountColumn] = children(row);
    const [, category, date] = children(details);
    const [amount] = children(amountColumn);
    expect(style(row)).toMatchObject({ backgroundColor: colors.surface, flexDirection: 'row' });
    expect(style(icon)).toMatchObject({ flexShrink: 0 });
    expect(style(details)).toMatchObject({ flex: 1, minWidth: 0 });
    expect(category.props).toMatchObject({ children: longCategory, numberOfLines: 1 });
    expect(date.props).toMatchObject({ children: longDate, numberOfLines: 2 });
    expect(style(date).color).toBe(colors.textMuted);
    expect(style(amountColumn)).toMatchObject({ maxWidth: '55%', flexShrink: 0 });
    expect(style(amount)).toMatchObject({ flexShrink: 1, textAlign: 'right' });
    expect(AmountText({ amountPaise }).props).toMatchObject({
      children: formatINR(amountPaise),
      adjustsFontSizeToFit: true,
    });

    // 360dp screen, 16dp dashboard insets, and 16dp row padding on each side.
    const available = 360 - 2 * 16 - 2 * (16 + 1);
    const minimumDetailsWidth = available * (1 - 0.55) - 44 - 12 - 8;
    expect(minimumDetailsWidth).toBeGreaterThan(60);
  });

  test('lets the category badge and its label shrink next to the summary amount', () => {
    const badge = CategoryBadge({ categoryId: 'category' });
    const [icon, name] = children(badge);
    expect(style(badge)).toMatchObject({ minWidth: 0, flexShrink: 1 });
    expect(style(icon)).toMatchObject({ flexShrink: 0 });
    expect(style(name)).toMatchObject({ minWidth: 0, flexShrink: 1 });
    expect(name.props).toMatchObject({ children: longCategory, numberOfLines: 1 });
  });
});
