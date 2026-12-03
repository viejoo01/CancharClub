import 'server-only'

import { createServiceClient } from '@/lib/supabase/server'
import type {
  ClubNotification,
  NotificationCategory,
  NotificationType,
} from '@/types/notifications'

/**
 * Registra explícitamente una notificación en el log del club (uso exclusivo interno de servidor).
 */
export async function recordClubNotification(params: {
  tenantId: string
  type: NotificationType
  category: NotificationCategory
  title: string
  message: string
  metadata?: Record<string, unknown>
  createdAt?: string
}): Promise<ClubNotification | null> {
  try {
    const notificationId = `notif-${Date.now()}-${Math.random().toString(36).substring(2, 8)}`
    const notif: ClubNotification = {
      id: notificationId,
      tenant_id: params.tenantId,
      type: params.type,
      category: params.category,
      title: params.title,
      message: params.message,
      created_at: params.createdAt || new Date().toISOString(),
      read: false,
      metadata: params.metadata || {},
    }

    const supabase = await createServiceClient()
    await supabase.from('audit_log').insert({
      tenant_id: params.tenantId,
      action: 'CLUB_NOTIFICATION',
      table_name: 'notifications',
      record_id: notificationId,
      new_data: notif,
      created_at: notif.created_at,
    })

    return notif
  } catch (err) {
    console.warn('[recordClubNotification] Warning recording notification:', err)
    return null
  }
}
