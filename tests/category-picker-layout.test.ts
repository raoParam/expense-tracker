import { Children, ReactElement } from 'react';
import { CategoryPicker } from '../src/components/CategoryPicker';
import { applyColorTheme, colors } from '../src/theme/colors';

jest.mock('react-native', () => ({
  View: 'View',
  Text: 'Text',
  TouchableOpacity: 'TouchableOpacity',
  ScrollView: 'ScrollView',
  StyleSheet: { create: (styles: unknown) => styles },
}));
jest.mock('@expo/vector-icons', () => ({ Ionicons: 'Ionicons' }));
jest.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({
    mode: 'light',
    resolvedMode: 'light',
    ready: true,
    setMode: jest.fn(),
  }),
}));

type ElementNode = ReactElement<{
  children?: React.ReactNode;
  style?: Record<string, unknown> | Record<string, unknown>[];
  numberOfLines?: number;
}>;

function children(element: ElementNode): ElementNode[] {
  return Children.toArray(element.props.children) as ElementNode[];
}

function flatStyle(element: ElementNode) {
  return Object.assign({}, ...[element.props.style].flat().filter(Boolean));
}

describe('CategoryPicker visibility in light and dark modes', () => {
  afterEach(() => applyColorTheme('light'));

  test.each(['light', 'dark'] as const)(
    'renders Academic & Stationery without single-line truncation in %s mode',
    (theme) => {
      applyColorTheme(theme);
      const tree = CategoryPicker({
        selectedCategoryId: 'academic',
        onSelectCategory: jest.fn(),
      }) as ElementNode;
      const [, grid] = children(tree);
      const chips = children(grid);
      const academicChip = chips.find((chip) => {
        const [, label] = children(chip);
        return label.props.children === 'Academic & Stationery';
      });

      expect(academicChip).toBeDefined();
      const [, label] = children(academicChip!);
      expect(label.props.numberOfLines).toBeUndefined();
      expect(flatStyle(academicChip!)).toMatchObject({ maxWidth: '100%' });

      const unselectedChip = chips.find((chip) => {
        const [, chipLabel] = children(chip);
        return chipLabel.props.children === 'Food & Mess';
      });
      expect(unselectedChip).toBeDefined();
      const [, unselectedLabel] = children(unselectedChip!);
      expect(flatStyle(unselectedChip!).backgroundColor).toBe(colors.surface);
      expect(flatStyle(unselectedLabel).color).toBe(colors.textSecondary);
    }
  );
});
