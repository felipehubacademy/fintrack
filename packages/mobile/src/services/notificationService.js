/**
 * Notification Service
 * 
 * Este serviço gerencia notificações push no app mobile.
 * 
 * SETUP NECESSÁRIO:
 * 1. Instalar: npx expo install expo-notifications expo-device expo-constants
 * 2. Configurar app.json com notificações
 * 3. Configurar backend para enviar push notifications
 * 
 * FUNCIONALIDADES:
 * - Solicitar permissões
 * - Registrar token de push
 * - Agendar notificações locais
 * - Lidar com notificações recebidas
 */

import * as Notifications from 'expo-notifications';
import * as Device from 'expo-device';
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabase';
import { t, formatMoney, formatPercent } from '@fintrack/shared/i18n';
import { categoryLabel } from '../utils/categoryLabel';

// Configurar como as notificações devem ser exibidas
Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldShowAlert: true,
    shouldPlaySound: true,
    shouldSetBadge: true,
  }),
});

class NotificationService {
  constructor() {
    this.expoPushToken = null;
    this.notificationListener = null;
    this.responseListener = null;
  }

  /**
   * Solicita permissão para notificações e registra o token
   */
  async registerForPushNotifications(userId) {
    if (!Device.isDevice) {
      return null;
    }

    const { status: existingStatus } = await Notifications.getPermissionsAsync();
    let finalStatus = existingStatus;

    if (existingStatus !== 'granted') {
      const { status } = await Notifications.requestPermissionsAsync();
      finalStatus = status;
    }

    if (finalStatus !== 'granted') {
      return null;
    }

    try {
      const tokenData = await Notifications.getExpoPushTokenAsync({
        projectId: Constants.expoConfig?.extra?.eas?.projectId || Constants.easConfig?.projectId,
      });
      const token = tokenData.data;

    this.expoPushToken = token;

    // Salvar token no backend
    if (userId) {
      await this.saveTokenToBackend(userId, token);
    }

    // Configurar listeners
    this.setupListeners();

    return token;
    } catch (error) {
    return null;
    }
  }

  /**
   * Salva o token no Supabase para o backend poder enviar notificações
   */
  async saveTokenToBackend(userId, token) {
    try {
      const { error } = await supabase
        .from('push_tokens')
        .upsert({
          user_id: userId,
          token: token,
          platform: Platform.OS,
          updated_at: new Date().toISOString(),
        }, {
          onConflict: 'user_id',
        });

      if (error) throw error;
    } catch (error) {
    }
  }

  /**
   * Configura listeners para notificações
   */
  setupListeners() {
    // Listener para notificações recebidas quando o app está aberto
    this.notificationListener = Notifications.addNotificationReceivedListener(notification => {
      // Você pode atualizar o estado do app aqui
    });

    // Listener para quando o usuário interage com a notificação
    this.responseListener = Notifications.addNotificationResponseReceivedListener(response => {
      // Navegar para a tela relevante
      const data = response.notification.request.content.data;
      this.handleNotificationTap(data);
    });
  }

  /**
   * Lida com o tap em uma notificação
   */
  handleNotificationTap(data) {
    if (!data?.type) return;
  }

  /**
   * Agenda uma notificação local
   */
  async scheduleLocalNotification({ title, body, data, trigger }) {
    try {
    const id = await Notifications.scheduleNotificationAsync({
      content: {
        title,
        body,
        data,
        sound: true,
      },
      trigger,
    });

    return id;
    } catch (error) {
    return null;
    }
  }

  /**
   * Cancela uma notificação agendada
   */
  async cancelScheduledNotification(notificationId) {
    try {
    await Notifications.cancelScheduledNotificationAsync(notificationId);
    } catch (error) {
    }
  }

  /**
   * Cancela todas as notificações agendadas
   */
  async cancelAllScheduledNotifications() {
    try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    } catch (error) {
    }
  }

  /**
   * Limpa listeners quando o componente é desmontado
   */
  cleanup() {
    if (this.notificationListener) {
      Notifications.removeNotificationSubscription(this.notificationListener);
    }
    if (this.responseListener) {
      Notifications.removeNotificationSubscription(this.responseListener);
    }
  }

  /**
   * HELPER: Agenda notificação de vencimento de conta
   */
  async scheduleBillDueNotification(bill, daysBefore = 3) {
    // Parse YYYY-MM-DD as a local date so the reminder lands on the right day.
    const [year, month, day] = String(bill.due_date).split('-').map(Number);
    const dueDate = new Date(year, month - 1, day, 9, 0, 0);
    const notificationDate = new Date(dueDate);
    notificationDate.setDate(notificationDate.getDate() - daysBefore);

    const now = new Date();
    if (notificationDate > now) {
      return await this.scheduleLocalNotification({
        // Texts use the language and currency the app is set to when scheduling.
        title: t('notifications.billDue.title'),
        body: t('notifications.billDue.body', {
          name: bill.description,
          count: daysBefore,
          amount: formatMoney(bill.amount),
        }),
        data: { type: 'bill_due', billId: bill.id },
        trigger: { date: notificationDate },
      });
    }

    return null;
  }

  /**
   * HELPER: Agenda notificação de orçamento excedido
   */
  async scheduleBudgetAlertNotification(category, spent, budget) {
    const percentage = (spent / budget) * 100;

    if (percentage >= 80) {
      return await this.scheduleLocalNotification({
        title: t('notifications.budgetAlert.title'),
        body: t('notifications.budgetAlert.body', {
          percent: formatPercent(percentage / 100),
          category: categoryLabel(category),
        }),
        data: { type: 'budget_alert', category },
        trigger: null, // Enviar imediatamente
      });
    }

    return null;
  }
}

// Exportar instância única
export const notificationService = new NotificationService();


