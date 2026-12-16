import { createThemedStyles } from '../../src/theme/themed-styles';
import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  ScrollView,
  TouchableOpacity,
  RefreshControl,
} from 'react-native';
import { router, useFocusEffect } from 'expo-router';
import { useSQLiteContext } from 'expo-sqlite';
import { Ionicons } from '@expo/vector-icons';
import { useAuth } from '../../src/context/AuthContext';
import { useTheme } from '../../src/context/ThemeContext';
import { SQLitePersonalExpenseRepository } from '../../src/repositories/personal-expense-repository';
import { PersonalExpense, MonthlySummary, ExpenseSummary } from '../../src/domain/types';
import { getCurrentYearMonth, formatMonthName } from '../../src/utils/date';
import { SummaryCard } from '../../src/components/SummaryCard';
import { ExpenseRow } from '../../src/components/ExpenseRow';
import { EmptyState } from '../../src/components/EmptyState';
import { Button } from '../../src/components/Button';
import { CategoryBadge } from '../../src/components/CategoryBadge';
import { AmountText } from '../../src/components/AmountText';
import { colors } from '../../src/theme/colors';
import { spacing, radii } from '../../src/theme/spacing';
import { typography } from '../../src/theme/typography';

export default function HomeScreen() {
  useTheme();
  const db = useSQLiteContext();
  const { user } = useAuth();
  const activeUserId = user?.uid || 'guest';
  const repo = React.useMemo(() => new SQLitePersonalExpenseRepository(db, activeUserId), [db, activeUserId]);

  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [recentExpenses, setRecentExpenses] = useState<PersonalExpense[]>([]);
  const [monthlySummary, setMonthlySummary] = useState<MonthlySummary>({
    year: getCurrentYearMonth().year,
    month: getCurrentYearMonth().month,
    totalAmountPaise: 0,
    expenseCount: 0,
    categoryBreakdown: {},
  });
  const [totalSummary, setTotalSummary] = useState<ExpenseSummary>({
    totalAmountPaise: 0,
    expenseCount: 0,
    categoryBreakdown: {},
  });

  const loadData = useCallback(async () => {
    try {
      const { year, month } = getCurrentYearMonth();
      const [summary, total, recent] = await Promise.all([
        repo.getMonthlySummary(year, month),
        repo.getTotalSummary(),
        repo.getAll({ sortBy: 'expenseDate', sortOrder: 'DESC' }),
      ]);
      setMonthlySummary(summary);
      setTotalSummary(total);
      setRecentExpenses(recent.slice(0, 5));
    } catch (err) {
      console.error('Failed to load home screen data:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [repo]);

  useFocusEffect(
    useCallback(() => {
      loadData();
    }, [loadData])
  );

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const { year, month } = getCurrentYearMonth();
  const monthTitle = formatMonthName(year, month);
  const showAllTimeFallback = monthlySummary.expenseCount === 0 && totalSummary.expenseCount > 0;
  const activeSummary = showAllTimeFallback ? totalSummary : monthlySummary;
  const summarySubtitle = showAllTimeFallback ? 'All Time' : monthTitle;
  const categoriesTitle = showAllTimeFallback ? 'Top Categories' : 'Top Categories this Month';

  return (
    <ScrollView
      style={styles.container}
      contentContainerStyle={styles.content}
      refreshControl={
        <RefreshControl refreshing={refreshing} onRefresh={onRefresh} colors={[colors.primary]} />
      }
    >

      {/* Current Month Spending Summary */}
      <SummaryCard
        title="Personal Spending"
        subtitle={summarySubtitle}
        totalPaise={activeSummary.totalAmountPaise}
        count={activeSummary.expenseCount}
      />

      {/* Quick Actions Row */}
      <View style={styles.actionRow}>
        <Button
          title="Add Expense"
          onPress={() => router.push('/expense/create')}
          variant="primary"
          icon={<Ionicons name="add-circle-outline" size={18} color={colors.textInverse} />}
          style={styles.actionButton}
        />
        <Button
          title="View All"
          onPress={() => router.push('/(tabs)/personal')}
          variant="secondary"
          icon={<Ionicons name="list-outline" size={18} color={colors.secondaryText} />}
          style={styles.actionButton}
        />
      </View>

      {/* Top Categories for Current Month */}
      {Object.keys(activeSummary.categoryBreakdown).length > 0 && (
        <View style={styles.section}>
          <Text style={styles.sectionHeader}>{categoriesTitle}</Text>
          <View style={styles.categoriesContainer}>
            {Object.entries(activeSummary.categoryBreakdown)
              .sort((a, b) => b[1].amountPaise - a[1].amountPaise)
              .slice(0, 4)
              .map(([catId, data]) => (
                <View key={catId} style={styles.categoryItem}>
                  <CategoryBadge categoryId={catId} size="medium" />
                  <AmountText
                    amountPaise={data.amountPaise}
                    variant="small"
                    color={colors.textPrimary}
                    style={styles.categoryAmount}
                  />
                </View>
              ))}
          </View>
        </View>
      )}

      {/* Recent Expenses List */}
      <View style={styles.section}>
        <View style={styles.sectionHeaderRow}>
          <Text style={styles.sectionHeader}>Recent Expenses</Text>
          {recentExpenses.length > 0 && (
            <TouchableOpacity onPress={() => router.push('/(tabs)/personal')}>
              <Text style={styles.viewAllText}>See all</Text>
            </TouchableOpacity>
          )}
        </View>

        {recentExpenses.length === 0 && !loading ? (
          <EmptyState
            title="No Expenses Recorded"
            message="Tap 'Add Expense' above to log your first personal expense."
            actionTitle="Add Your First Expense"
            onAction={() => router.push('/expense/create')}
          />
        ) : (
          recentExpenses.map((expense) => (
            <ExpenseRow
              key={expense.id}
              expense={expense}
              onPress={() => router.push(`/expense/${expense.id}`)}
            />
          ))
        )}
      </View>
    </ScrollView>
  );
}

const styles = createThemedStyles(() => ({
  container: {
    flex: 1,
    backgroundColor: colors.background,
  },
  content: {
    padding: spacing.lg,
    paddingBottom: spacing.xxxl,
  },
  actionRow: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.xl,
  },
  actionButton: {
    flex: 1,
  },
  section: {
    marginBottom: spacing.xl,
  },
  sectionHeaderRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  sectionHeader: {
    ...typography.sectionTitle,
    marginBottom: spacing.xs,
  },
  viewAllText: {
    ...typography.caption,
    color: colors.primary,
    fontWeight: '600',
  },
  categoriesContainer: {
    backgroundColor: colors.surface,
    borderRadius: radii.lg,
    padding: spacing.md,
    borderWidth: 1,
    borderColor: colors.border,
    gap: spacing.sm,
  },
  categoryItem: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  categoryAmount: {
    maxWidth: '55%',
    flexShrink: 0,
    textAlign: 'right',
  },
}));
