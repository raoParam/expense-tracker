import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { ApiError } from '../services/api-client';
import { ExpenseClientService, PaymentReminderStatus, SharedExpense } from '../services/expense-client';
import { colors } from '../theme/colors';
import { spacing } from '../theme/spacing';
import { createThemedStyles } from '../theme/themed-styles';
import { typography } from '../theme/typography';
import { Button } from './Button';

export function PaymentReminderAction({ expense }: { expense: SharedExpense }) {
  const [status, setStatus] = useState<PaymentReminderStatus | null>(null);
  const [checking, setChecking] = useState(true);
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);
  const sendingRef = useRef(false);
  const request = useRef(0);

  const refresh = useCallback(async () => {
    if (sendingRef.current) return;
    const current = ++request.current;
    setChecking(true);
    setFeedback(null);
    try {
      const result = await ExpenseClientService.getPaymentReminderStatus(expense._id);
      if (request.current === current) setStatus(result);
    } catch (error) {
      if (request.current === current) {
        setStatus(null);
        setFeedback(error instanceof Error ? error.message : 'Could not check payment reminders.');
      }
    } finally {
      if (request.current === current) setChecking(false);
    }
  }, [expense]);

  useEffect(() => {
    void refresh();
    return () => { if (!sendingRef.current) request.current += 1; };
  }, [refresh]);

  const nextAllowedAt = status?.nextAllowedAt;
  useEffect(() => {
    if (!nextAllowedAt) return;
    const delay = Math.max(0, new Date(nextAllowedAt).getTime() - Date.now());
    const timer = setTimeout(() => { void refresh(); }, delay);
    return () => clearTimeout(timer);
  }, [nextAllowedAt, refresh]);

  const remind = async () => {
    if (sendingRef.current || checking || !status?.eligibleCount) return;
    sendingRef.current = true;
    const current = ++request.current;
    setSending(true);
    setFeedback(null);
    try {
      const result = await ExpenseClientService.remindPendingMembers(expense._id);
      if (request.current !== current) return;
      setStatus(result);
      if (result.sentCount === 0) {
        setFeedback('No devices accepted the reminder. The 24-hour cooldown still applies.');
      } else if (result.sentCount < result.attemptedCount) {
        setFeedback(`Reminder sent to ${result.sentCount} of ${result.attemptedCount} members.`);
      } else {
        setFeedback(result.sentCount === 1 ? 'Reminder sent to 1 member.' : `Reminder sent to ${result.sentCount} members.`);
      }
    } catch (error) {
      if (request.current !== current) return;
      if (error instanceof ApiError &&
          (error.code === 'PAYMENT_REMINDER_COOLDOWN' || error.code === 'NO_OUTSTANDING_PAYMENT')) {
        setStatus(error.details);
      }
      setFeedback(error instanceof Error ? error.message : 'Could not send a payment reminder.');
    } finally {
      sendingRef.current = false;
      setSending(false);
    }
  };

  return (
    <View style={styles.container}>
      {status?.outstandingCount === 0 ? (
        <Text style={styles.caption}>No outstanding shares for this expense.</Text>
      ) : (
        <Button
          title={!status && feedback ? 'Retry reminder check' : 'Remind pending members'}
          onPress={!status ? refresh : remind}
          variant="outline"
          loading={checking || sending}
          disabled={status !== null && status.eligibleCount === 0}
        />
      )}
      {nextAllowedAt && (
        <Text style={styles.caption}>
          {status?.eligibleCount ? 'Others can be reminded after ' : 'Next reminder available '}
          {new Date(nextAllowedAt).toLocaleString()}
        </Text>
      )}
      {feedback && <Text accessibilityLiveRegion="polite" style={styles.caption}>{feedback}</Text>}
    </View>
  );
}

const styles = createThemedStyles(() => ({
  container: { gap: spacing.sm, marginBottom: spacing.md },
  caption: { ...typography.caption, color: colors.textSecondary },
}));
