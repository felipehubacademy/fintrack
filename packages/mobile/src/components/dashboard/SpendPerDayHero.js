import React from 'react';
import { View, StyleSheet } from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import { TrendingUp } from 'lucide-react-native';
import { Text } from '../ui/Text';
import { AnimatedNumber } from '../ui/AnimatedNumber';
import { WhatsAppButton } from '../ui/WhatsAppButton';
import { useTheme } from '../../contexts/ThemeContext';
import { useI18n } from '../../contexts/I18nContext';
import { ordinalDay } from '../../utils/dailyAllowance';
import { splitTemplate } from '../../utils/template';
import { typography } from '../../theme';

export function SpendPerDayHero({ allowance }) {
  const { colors, isDark } = useTheme();
  const { t, formatMoney, language } = useI18n();

  if (!allowance) {
    return (
      <LinearGradient
        colors={isDark ? ['#1A3A6A', '#0F2444'] : [colors.brand.primary, '#3B82F6']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.card, styles.heroGradient]}
      >
        <View style={styles.heroIconRow}>
          <TrendingUp size={20} color="rgba(255,255,255,0.7)" />
        </View>
        <Text style={[styles.number, { color: '#FFFFFF' }]}>R$ —</Text>
        <Text style={[styles.heroSubtitle, { color: 'rgba(255,255,255,0.8)' }]}>
          {t('dashboard.hero.noDataHint')}
        </Text>
      </LinearGradient>
    );
  }

  const number = [styles.number, typography.tabularNums, { color: colors.text.primary }];

  if (!allowance.hasIncome) {
    const example = t('dashboard.hero.incomeExample');
    return (
      <LinearGradient
        colors={isDark ? ['#1A3A6A', '#0F2444'] : [colors.brand.primary, '#3B82F6']}
        start={{ x: 0, y: 0 }}
        end={{ x: 1, y: 1 }}
        style={[styles.card, styles.heroGradient]}
      >
        <Text style={[styles.label, { color: 'rgba(255,255,255,0.8)' }]}>{t('dashboard.hero.noIncomeTitle')}</Text>
        <AnimatedNumber value={allowance.spent} style={[styles.number, typography.tabularNums, { color: '#FFFFFF' }]} />
        <Text style={[styles.hint, { color: 'rgba(255,255,255,0.75)' }]}>
          {t('dashboard.hero.noIncomeHint', { example })}
        </Text>
        <WhatsAppButton text={example} style={styles.button} />
      </LinearGradient>
    );
  }

  // Bills and spending already above income.
  if (allowance.available <= 0) {
    const [before, after] = splitTemplate(t('dashboard.hero.over'), 'amount');
    return (
      <View style={[styles.card, { backgroundColor: colors.background.secondary }]}>
        <Text
          style={[styles.sentence, { color: colors.text.primary }]}
          accessibilityLabel={t('dashboard.hero.over', { amount: formatMoney(allowance.overBy) })}
        >
          {before}
          <Text style={[styles.inlineNumber, typography.tabularNums, { color: colors.error.main }]}>
            {formatMoney(allowance.overBy)}
          </Text>
          {after}
        </Text>
        <Text style={[styles.hint, { color: colors.text.secondary }]}>{t('dashboard.hero.overHint')}</Text>
      </View>
    );
  }

  const day = ordinalDay(allowance.lastDay, language);
  const [before, after] = splitTemplate(t('dashboard.hero.perDay', { day }), 'amount');
  return (
    <View style={[styles.card, { backgroundColor: colors.background.secondary }]}>
      <Text
        style={[styles.sentence, { color: colors.text.primary }]}
        accessibilityLabel={t('dashboard.hero.perDayA11y', { amount: formatMoney(allowance.perDay), day })}
      >
        {before}
        <AnimatedNumber value={allowance.perDay} style={[styles.inlineNumber, { color: colors.brand.primary }]} />
        {after}
      </Text>
      <Text style={[styles.hint, { color: colors.text.secondary }]}>
        {t('dashboard.hero.daysLeft', {
          count: allowance.daysLeft,
          committed: formatMoney(allowance.committed),
        })}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { borderRadius: 16, padding: 20 },
  heroGradient: { padding: 24 },
  heroIconRow: { marginBottom: 8 },
  heroSubtitle: { fontSize: 15, lineHeight: 21, marginTop: 12 },
  label: { fontSize: 15, fontWeight: '500', marginBottom: 4 },
  number: { fontSize: 40, fontWeight: '800', letterSpacing: -1 },
  sentence: { fontSize: 26, lineHeight: 34, fontWeight: '600', letterSpacing: -0.3 },
  inlineNumber: { fontSize: 26, fontWeight: '800' },
  hint: { fontSize: 15, lineHeight: 21, marginTop: 12 },
  button: { marginTop: 16, alignSelf: 'flex-start' },
});
