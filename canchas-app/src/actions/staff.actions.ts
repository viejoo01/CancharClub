'use server'
// src/actions/staff.actions.ts
// ==============================================================================
// SERVER ACTIONS — Gestión de Equipo, Empleados y Permisos (Multiusuario)
// ==============================================================================

import { createServiceClient } from '@/lib/supabase/server'
import { revalidatePath } from 'next/cache'
import { validatePasswordStrength, assertTenantAdmin, assertTenantMember } from '@/lib/auth-security'

export type StaffRole = 'TENANT_ADMIN' | 'TENANT_STAFF'

const ALLOWED_STAFF_ROLES = new Set<StaffRole>(['TENANT_ADMIN', 'TENANT_STAFF'])

export interface StaffMember {
  id: string
  full_name: string
  email: string
  phone: string | null
  role: StaffRole
  created_at: string
  last_sign_in_at?: string | null
}

const staffCache = new Map<string, { data: StaffMember[]; expiresAt: number }>()

async function invalidateStaffCache(tenantId?: string | null) {
  if (tenantId) staffCache.delete(tenantId)
  else staffCache.clear()
}

/**
 * Obtiene la lista de colaboradores reales del club desde PostgreSQL y Supabase Auth.
 * Si el club no tiene colaboradores adicionales o solo tiene al dueño, devuelve únicamente
 * los registros que verdaderamente existen en la base de datos (nunca datos ficticios).
 */
export async function getClubStaff(
  tenantId: string
): Promise<{ success: boolean; staff: StaffMember[]; error?: string }> {
  try {
    if (!tenantId || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(tenantId)) {
      return { success: true, staff: [] }
    }

    const authCheck = await assertTenantMember(tenantId)
    if (!authCheck.authorized) {
      return { success: false, staff: [], error: authCheck.error || 'Acceso no autorizado al equipo de este club' }
    }

    const cached = staffCache.get(tenantId)
    if (cached && cached.expiresAt > Date.now()) {
      return { success: true, staff: cached.data }
    }

    const supabase = await createServiceClient()

    // 1. Consultar perfiles asociados al club con roles autorizados
    const { data: profiles, error } = await supabase
      .from('profiles')
      .select('id, full_name, phone, role, created_at')
      .eq('tenant_id', tenantId)
      .in('role', ['TENANT_ADMIN', 'TENANT_STAFF'])
      .order('created_at', { ascending: false })

    if (error) {
      console.error('[getClubStaff] Error al consultar profiles:', error.message)
      return { success: false, staff: [], error: error.message }
    }

    if (!profiles || profiles.length === 0) {
      return { success: true, staff: [] }
    }

    // 2. Resolver emails desde Supabase Auth (donde reside el email del usuario)
    const staff: StaffMember[] = await Promise.all(
      profiles.map(async (p) => {
        let email = ''
        let lastSignIn: string | null = null
        try {
          const { data: userData } = await supabase.auth.admin.getUserById(p.id)
          if (userData?.user) {
            email = userData.user.email || ''
            lastSignIn = userData.user.last_sign_in_at || null
          }
        } catch {
          // Si no se puede resolver el auth user, continúa con email vacío
        }

        return {
          id: p.id,
          full_name: p.full_name || 'Colaborador',
          email,
          phone: p.phone || null,
          role: p.role as StaffRole,
          created_at: p.created_at,
          last_sign_in_at: lastSignIn,
          // assigned_password NO se incluye en la respuesta al frontend por seguridad
        }
      })
    )

    staffCache.set(tenantId, { data: staff, expiresAt: Date.now() + 60000 })
    return { success: true, staff }
  } catch (err) {
    console.error('[getClubStaff] Exception:', err)
    return { success: false, staff: [], error: 'Error inesperado al consultar equipo' }
  }
}

/**
 * Invita o crea un nuevo miembro del equipo en la base de datos real.
 */
export async function inviteStaffMember(params: {
  tenantId: string
  fullName: string
  email: string
  role: StaffRole
  phone?: string
  password?: string
}): Promise<{ success: boolean; member?: StaffMember; error?: string }> {
  try {
    if (!params.tenantId || !params.fullName.trim() || !params.email.trim()) {
      return { success: false, error: 'Por favor completá todos los campos requeridos.' }
    }

    if (!ALLOWED_STAFF_ROLES.has(params.role)) {
      return { success: false, error: 'Rol inválido. Solo se permiten roles de administrador o encargado.' }
    }

    if (params.password && params.password.trim().length < 8) {
      return { success: false, error: 'La contraseña debe tener al menos 8 caracteres.' }
    }

    const authCheck = await assertTenantAdmin(params.tenantId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error || 'Acceso no autorizado: requiere rol de Administrador del Club.' }
    }

    const supabase = await createServiceClient()
    const cleanEmail = params.email.trim().toLowerCase()
    const cleanName = params.fullName.trim()
    const cleanPhone = params.phone?.trim() || null
    const chosenPassword = params.password?.trim() || `Club${Math.floor(100000 + Math.random() * 900000)}`

    // 1. Buscar si ya existe una cuenta de usuario con este correo
    const { data: usersData } = await supabase.auth.admin.listUsers({ page: 1, perPage: 1000 })
    const existingUser = usersData?.users?.find(u => u.email?.toLowerCase() === cleanEmail)
    let userId = existingUser?.id

    // 2. Si no existe, crear el usuario en Supabase Auth
    if (!existingUser) {
      const { data: newUser, error: createErr } = await supabase.auth.admin.createUser({
        email: cleanEmail,
        password: chosenPassword,
        email_confirm: true,
        user_metadata: {
          full_name: cleanName,
          phone: cleanPhone,
        },
      })

      if (createErr || !newUser?.user) {
        console.error('[inviteStaffMember] Error al crear auth user:', createErr?.message)
        return { success: false, error: createErr?.message || 'Error al generar la cuenta del colaborador' }
      }
      userId = newUser.user.id
    } else {
      // SEGURIDAD CRÍTICA ANTI-ACCOUNT TAKEOVER:
      // Validar si el usuario ya pertenece a otro club o es Superadmin
      const { data: existingProfile } = await supabase
        .from('profiles')
        .select('id, tenant_id, role')
        .eq('id', existingUser.id)
        .maybeSingle()

      if (existingProfile) {
        if (existingProfile.tenant_id && existingProfile.tenant_id !== params.tenantId) {
          return {
            success: false,
            error: 'Este correo electrónico ya está registrado y pertenece a otro club. No es posible asociarlo a este club.',
          }
        }
        if (existingProfile.role === 'SUPERADMIN') {
          return {
            success: false,
            error: 'No es posible invitar a una cuenta de Superadmin como personal del club.',
          }
        }
      }

      // Si el usuario ya existe, NUNCA sobreescribir su contraseña desde la invitación de un tercero
      if (params.password?.trim()) {
        return {
          success: false,
          error: 'Este usuario ya cuenta con una cuenta activa en el sistema. Debe usar sus credenciales existentes.',
        }
      }

      // Limpiar metadatos residuales y sincronizar nombre si corresponde
      const currentMeta = { ...(existingUser.user_metadata || {}) }
      delete currentMeta.assigned_password
      delete currentMeta.initial_password
      delete currentMeta.password

      await supabase.auth.admin.updateUserById(existingUser.id, {
        email_confirm: true,
        user_metadata: {
          ...currentMeta,
          full_name: cleanName,
          phone: cleanPhone || existingUser.user_metadata?.phone,
        },
      })
      userId = existingUser.id
    }

    if (!userId) {
      return { success: false, error: 'No se pudo vincular la cuenta de usuario' }
    }

    // 3. Crear o actualizar el perfil en la tabla profiles
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .upsert({
        id: userId,
        tenant_id: params.tenantId,
        full_name: cleanName,
        phone: cleanPhone,
        role: params.role,
      })
      .select('id, full_name, phone, role, created_at')
      .single()

    if (profileErr || !profile) {
      console.error('[inviteStaffMember] Error al guardar perfil:', profileErr?.message)
      return { success: false, error: profileErr?.message || 'Error al guardar el colaborador en la base de datos' }
    }

    await invalidateStaffCache(params.tenantId)
    revalidatePath('/dashboard/equipo')
    revalidatePath('/superadmin')
    return {
      success: true,
      member: {
        id: profile.id,
        full_name: profile.full_name,
        email: cleanEmail,
        phone: profile.phone,
        role: profile.role as StaffRole,
        created_at: profile.created_at,
      },
    }
  } catch (err) {
    console.error('[inviteStaffMember] Exception:', err)
    return { success: false, error: 'Error inesperado al agregar colaborador' }
  }
}

/**
 * Actualiza el rol de un colaborador en la base de datos real.
 */
export async function updateStaffRole(
  profileId: string,
  newRole: StaffRole,
  tenantId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!tenantId) {
      return { success: false, error: 'tenant_id requerido para cambiar el rol.' }
    }

    if (!ALLOWED_STAFF_ROLES.has(newRole)) {
      return { success: false, error: 'Rol inválido. Solo se permiten roles de administrador o encargado.' }
    }

    const authCheck = await assertTenantAdmin(tenantId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error || 'Acceso no autorizado: requiere rol de Administrador.' }
    }

    const supabase = await createServiceClient()
    // Scope estricto al tenant del caller y protegido contra escalación desde/hacia SUPERADMIN
    const { error } = await supabase
      .from('profiles')
      .update({ role: newRole })
      .eq('id', profileId)
      .eq('tenant_id', tenantId)
      .neq('role', 'SUPERADMIN')

    if (error) {
      console.error('[updateStaffRole] Error al actualizar rol:', error.message)
      return { success: false, error: error.message }
    }

    await invalidateStaffCache(tenantId)
    revalidatePath('/dashboard/equipo')
    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('[updateStaffRole] Exception:', err)
    return { success: false, error: 'Error al actualizar el rol' }
  }
}

/**
 * Permite al administrador del club actualizar la contraseña de un colaborador (encargado o admin).
 */
export async function updateStaffPassword(params: {
  tenantId: string
  staffProfileId: string
  newPassword: string
}): Promise<{ success: boolean; error?: string }> {
  try {
    const cleanPwd = params.newPassword?.trim()
    const pwdCheck = validatePasswordStrength(cleanPwd)
    if (!pwdCheck.valid) {
      return { success: false, error: pwdCheck.error }
    }

    if (!params.tenantId || !params.staffProfileId) {
      return { success: false, error: 'Parámetros incompletos.' }
    }

    const authCheck = await assertTenantAdmin(params.tenantId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error || 'Acceso no autorizado: requiere rol de Administrador.' }
    }

    const supabase = await createServiceClient()

    // Validar que el perfil pertenezca a este club (tenant isolation)
    const { data: profile, error: profileErr } = await supabase
      .from('profiles')
      .select('id, full_name, tenant_id')
      .eq('id', params.staffProfileId)
      .eq('tenant_id', params.tenantId)
      .maybeSingle()

    if (profileErr || !profile) {
      return { success: false, error: 'Colaborador no encontrado en este club.' }
    }

    // Obtener metadata actual del usuario en Auth
    const { data: userData, error: getUserErr } = await supabase.auth.admin.getUserById(params.staffProfileId)
    if (getUserErr || !userData?.user) {
      return { success: false, error: 'No se encontró la cuenta de autenticación del usuario.' }
    }

    const cleanMeta = {
      ...(userData.user.user_metadata || {}),
    }
    delete cleanMeta.assigned_password
    delete cleanMeta.initial_password
    delete cleanMeta.password

    // Actualizar la contraseña en Supabase Auth (asegurando confirmación de email)
    const { error: updateErr } = await supabase.auth.admin.updateUserById(params.staffProfileId, {
      password: cleanPwd,
      email_confirm: true,
      user_metadata: cleanMeta,
    })

    if (updateErr) {
      return { success: false, error: updateErr.message }
    }

    await invalidateStaffCache(params.tenantId)
    revalidatePath('/dashboard/equipo')
    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('[updateStaffPassword] Exception:', err)
    return { success: false, error: 'Error inesperado al actualizar la contraseña.' }
  }
}

/**
 * Elimina o revoca el acceso a un colaborador en la base de datos real.
 */
export async function removeStaffMember(
  profileId: string,
  tenantId: string
): Promise<{ success: boolean; error?: string }> {
  try {
    if (!tenantId) {
      return { success: false, error: 'tenant_id requerido para eliminar un colaborador.' }
    }

    const authCheck = await assertTenantAdmin(tenantId)
    if (!authCheck.authorized) {
      return { success: false, error: authCheck.error || 'Acceso no autorizado: requiere rol de Administrador.' }
    }

    if (authCheck.user?.id === profileId) {
      return { success: false, error: 'No podés eliminar tu propia cuenta de administrador.' }
    }

    const supabase = await createServiceClient()

    // Verificar que el perfil pertenezca al club del caller (anti-IDOR)
    const { data: profile } = await supabase
      .from('profiles')
      .select('id')
      .eq('id', profileId)
      .eq('tenant_id', tenantId)
      .maybeSingle()

    if (!profile) {
      return { success: false, error: 'Colaborador no encontrado en este club.' }
    }

    // 1. Desvincular referencias en bookings si las hubiere para evitar violaciones de clave foránea
    try {
      await supabase
        .from('bookings')
        .update({ created_by_staff_id: null })
        .eq('created_by_staff_id', profileId)
    } catch {}

    // 2. Eliminar el perfil en la tabla profiles
    const { error } = await supabase
      .from('profiles')
      .delete()
      .eq('id', profileId)

    if (error) {
      console.error('[removeStaffMember] Error al eliminar perfil:', error.message)
      return { success: false, error: error.message }
    }

    // 3. Opcionalmente eliminar el usuario de Supabase Auth
    try {
      await supabase.auth.admin.deleteUser(profileId)
    } catch {}

    await invalidateStaffCache(tenantId)
    revalidatePath('/dashboard/equipo')
    revalidatePath('/superadmin')
    return { success: true }
  } catch (err) {
    console.error('[removeStaffMember] Exception:', err)
    return { success: false, error: 'Error al eliminar colaborador' }
  }
}

