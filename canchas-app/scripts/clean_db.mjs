import { createClient } from '@supabase/supabase-js'

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY

if (!supabaseUrl || !serviceRoleKey) {
  console.error('ERROR: Faltan NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY en el entorno.')
  process.exit(1)
}

if (process.env.NODE_ENV === 'production' || !process.argv.includes('--confirm-wipe')) {
  console.error('ERROR: Este script borra toda la base de datos. Solo puede ejecutarse fuera de producción con --confirm-wipe.')
  process.exit(1)
}

const supabase = createClient(supabaseUrl, serviceRoleKey)

const superAdminIds = (process.env.SUPERADMIN_USER_IDS || '')
  .split(',')
  .map((id) => id.trim())
  .filter(Boolean)

async function main() {
  console.log('\n=== LIMPIEZA TOTAL Y PROFUNDA DE LA BASE DE DATOS ===\n')

  // 0. Limpiar audit_log (cantina, comandas, turnos fijos)
  const { error: alErr } = await supabase.from('audit_log').delete().gt('id', 0)
  console.log('Audit log:', alErr?.message || 'ALL DELETED')

  // 1. Delete all bookings
  const { error: bErr } = await supabase.from('bookings').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  console.log('Bookings:', bErr?.message || 'ALL DELETED')

  // 2. Delete all price_rules
  const { error: prErr } = await supabase.from('price_rules').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  console.log('Price rules:', prErr?.message || 'ALL DELETED')

  // 3. Delete all tournaments
  const { error: tErr } = await supabase.from('tournaments').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  console.log('Tournaments:', tErr?.message || 'ALL DELETED')

  // 4. Delete all courts
  const { error: cErr } = await supabase.from('courts').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  console.log('Courts:', cErr?.message || 'ALL DELETED')

  // 5. Unlink superadmin profiles from any tenant
  const { error: unlinkErr } = await supabase
    .from('profiles')
    .update({ tenant_id: null })
    .in('id', superAdminIds)
  console.log('Unlink superadmins from tenant:', unlinkErr?.message || 'OK')

  // 6. Delete all non-superadmin profiles
  const { error: pfErr } = await supabase
    .from('profiles')
    .delete()
    .not('id', 'in', `(${superAdminIds.map(id => `"${id}"`).join(',')})`)
  console.log('Profiles (non-superadmin):', pfErr?.message || 'DELETED')

  // 7. Delete non-superadmin auth users
  const { data: usersData } = await supabase.auth.admin.listUsers()
  const toDelete = usersData?.users?.filter(u => !superAdminIds.includes(u.id)) || []
  console.log('Auth users to delete:', toDelete.map(u => u.email))
  for (const u of toDelete) {
    const { error } = await supabase.auth.admin.deleteUser(u.id)
    console.log('  Auth user:', u.email, error?.message || 'DELETED')
  }

  // 8. Delete ALL tenants
  const { error: tenErr } = await supabase.from('tenants').delete().neq('id', '00000000-0000-0000-0000-000000000000')
  console.log('Tenants:', tenErr?.message || 'ALL DELETED')

  // 9. Final verification
  console.log('\n--- VERIFICACIÓN FINAL ---')
  const { data: remainingTenants } = await supabase.from('tenants').select('id, name')
  const { data: remainingCourts } = await supabase.from('courts').select('id')
  const { data: remainingBookings } = await supabase.from('bookings').select('id')
  const { data: remainingProfiles } = await supabase.from('profiles').select('id, full_name, role, tenant_id')
  const { data: remainingUsers } = await supabase.auth.admin.listUsers()

  console.log('Tenants restantes (debe ser 0):', remainingTenants?.length)
  console.log('Courts restantes (debe ser 0):', remainingCourts?.length)
  console.log('Bookings restantes (debe ser 0):', remainingBookings?.length)
  console.log('Profiles restantes (solo 2 superadmins):', remainingProfiles)
  console.log('Auth users restantes (solo 2 superadmins):', remainingUsers?.users?.map(u => ({ id: u.id, email: u.email })))
}

main().catch(err => console.error(err))
