'use client'

import { useCallback, useEffect, useState } from 'react'
import { useApp } from '@/lib/app-context'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Badge } from '@/components/ui/badge'
import { Switch } from '@/components/ui/switch'
import { Slider } from '@/components/ui/slider'
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from '@/components/ui/dialog'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { cn } from '@/lib/utils'
import { getRolLabel } from '@/lib/helpers'
import { Plus, Edit, Trash2, UserCheck, UserX, Shield, KeyRound, Ban, LockOpen, ListChecks } from 'lucide-react'
import { enPausaPorLimite } from '@/lib/pausa-limite'
import { showToast } from '@/components/toast'
import { Usuario, Rol, PermisosDescuento } from '@/lib/types'
import {
  ETIQUETAS_PERMISO,
  PERMISOS,
  PERMISOS_ACCION,
  PERMISOS_MENU,
  esRolAdmin,
  permisoDeTemporal,
  permisosPermanentes,
  type Permiso,
} from '@/lib/permisos-api'

export function UsuariosPage() {
  const {
    state,
    crearUsuarioApi,
    actualizarUsuarioApi,
    eliminarUsuarioApi,
    guardarPermisosDescuento,
    getPermisosEspecialesApi,
    otorgarPermisoEspecialApi,
    revocarPermisoEspecialApi,
    recargarUsuarios,
    guardarPermisosUsuarioApi,
  } = useApp()
  const { usuarios, permisosDescuento, usuarioActual } = state
  const esAdmin = usuarioActual?.rol === 'admin' || usuarioActual?.rol === 'administrador'

  // Estado de bloqueo por PIN (sesión 4): el admin ve la lista fresca al
  // abrir la pantalla y cada 30 s mientras está visible.
  useEffect(() => {
    if (!esAdmin) return
    void recargarUsuarios()
    const id = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !enPausaPorLimite()) void recargarUsuarios(true)
    }, 30_000)
    return () => window.clearInterval(id)
  }, [esAdmin, recargarUsuarios])

  const [desbloqueando, setDesbloqueando] = useState<string | null>(null)
  const handleDesbloquear = async (usuario: Usuario) => {
    setDesbloqueando(usuario.id)
    try {
      const res = await fetch('/api/auth/desbloquear', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ usuario_id: usuario.id }),
      })
      if (!res.ok) {
        const data = await res.json().catch(() => ({}))
        throw new Error(data?.error || 'No se pudo desbloquear')
      }
      await recargarUsuarios()
      showToast(`${usuario.nombre} desbloqueado`, 'success')
    } catch (error: any) {
      showToast(error?.message || 'No se pudo desbloquear', 'error')
    } finally {
      setDesbloqueando(null)
    }
  }

  const [showDialog, setShowDialog] = useState(false)
  const [editingUsuario, setEditingUsuario] = useState<Usuario | null>(null)
  const [formData, setFormData] = useState({
    nombre: '',
    email: '',
    rol: 'mesero' as Rol,
    rolesAdicionales: [] as Rol[],
    pin: '',
    pinActual: '',
    activo: true
  })

  const [showPermisosDialog, setShowPermisosDialog] = useState(false)
  const [permisosEdit, setPermisosEdit] = useState(permisosDescuento)

  const handleOpenNew = () => {
    setEditingUsuario(null)
    setFormData({
      nombre: '',
      email: '',
      rol: 'mesero',
      rolesAdicionales: [],
      pin: '',
      pinActual: '',
      activo: true
    })
    setShowDialog(true)
  }

  const handleEdit = (usuario: Usuario) => {
    setEditingUsuario(usuario)
    setFormData({
      nombre: usuario.nombre,
      email: usuario.email,
      rol: usuario.rol,
      rolesAdicionales: (usuario.roles_adicionales || []) as Rol[],
      pin: '',
      pinActual: '',
      activo: usuario.activo
    })
    setShowDialog(true)
  }

  const handleDelete = async (usuarioId: string) => {
    // Las reglas (uno mismo, último admin, historial) las decide el servidor y su mensaje sale en el aviso.
    try {
      await eliminarUsuarioApi(usuarioId)
      showToast('Usuario eliminado', 'success')
    } catch (error: any) {
      showToast(error?.message || 'Error al eliminar usuario', 'error')
    }
  }

  const handleToggleActivo = async (usuario: Usuario) => {
    try {
      await actualizarUsuarioApi(usuario.id, { activo: !usuario.activo })
      showToast(usuario.activo ? 'Usuario desactivado' : 'Usuario activado', 'success')
    } catch (error: any) {
      showToast(error?.message || 'Error al actualizar usuario', 'error')
    }
  }

  const handleSave = async () => {
    if (!formData.nombre.trim() || !formData.email.trim()) {
      showToast('Nombre y email son requeridos', 'error')
      return
    }

    if (!editingUsuario && !formData.pin) {
      showToast('El PIN es requerido para nuevos usuarios', 'error')
      return
    }

    if (formData.pin && formData.pin.length < 4) {
      showToast('El PIN debe tener al menos 4 dígitos', 'error')
      return
    }

    try {
      // El backend valida los roles_adicionales, pero filtramos en el
      // cliente también: si el rol principal pasó a admin, no se
      // mandan adicionales (no tendría sentido); y nunca incluimos al
      // propio rol principal.
      const esAdminRolPrincipal =
        formData.rol === 'admin' || formData.rol === 'administrador'
      const rolesAdicLimpios = esAdminRolPrincipal
        ? []
        : Array.from(
            new Set(
              (formData.rolesAdicionales || []).filter(
                (r) =>
                  r !== formData.rol &&
                  r !== 'admin' &&
                  r !== 'administrador',
              ),
            ),
          )

      if (editingUsuario) {
        const updates: any = {
          nombre: formData.nombre,
          email: formData.email,
          rol: formData.rol,
          roles_adicionales: rolesAdicLimpios,
          activo: formData.activo,
        }
        // F44 (14.5b-2): se manda el PIN en claro y el servidor lo hashea (nunca un hash del navegador).
        // Al cambiar el PROPIO PIN el servidor exige el PIN actual.
        if (formData.pin) {
          updates.pin = formData.pin
          if (editingUsuario.id === usuarioActual?.id) {
            if (!formData.pinActual) {
              showToast('Escribe tu PIN actual para cambiar tu propio PIN', 'error')
              return
            }
            updates.pin_actual = formData.pinActual
          }
        }
        await actualizarUsuarioApi(editingUsuario.id, updates)
        showToast('Usuario actualizado', 'success')
      } else {
        await crearUsuarioApi({
          nombre: formData.nombre,
          email: formData.email,
          rol: formData.rol,
          roles_adicionales: rolesAdicLimpios,
          activo: formData.activo,
          pin: formData.pin,
        })
        showToast('Usuario creado', 'success')
      }

      setShowDialog(false)
    } catch (error: any) {
      showToast(error?.message || 'Error al guardar usuario', 'error')
    }
  }

  const handleSavePermisos = async () => {
    const permisos = Object.entries(permisosEdit).map(([rol, permiso]) => ({
      rol,
      puede_aplicar: permiso.puede,
      limite_maximo: permiso.limiteMax,
      requiere_motivo: permiso.requiereMotivo,
    }))
    const ok = await guardarPermisosDescuento(permisos)
    if (ok) {
      showToast('Permisos actualizados', 'success')
      setShowPermisosDialog(false)
    }
  }

  // ─── Permisos por usuario (sesión 29): ticks de menús y acciones ──────────
  // El admin marca qué ve y qué puede hacer cada persona. Sin personalizar, rige "según su rol". Un admin
  // tiene todos y no se edita (el servidor responde 409). Rige sin que la persona vuelva a ingresar.
  const [usuarioTicks, setUsuarioTicks] = useState<Usuario | null>(null)
  const [ticksSel, setTicksSel] = useState<Permiso[]>([])
  const [ticksGuardando, setTicksGuardando] = useState(false)

  const abrirTicks = (usuario: Usuario) => {
    setUsuarioTicks(usuario)
    setTicksSel(permisosPermanentes(usuario))
  }

  const alternarTick = (p: Permiso) => {
    setTicksSel((prev) => (prev.includes(p) ? prev.filter((x) => x !== p) : PERMISOS.filter((x) => x === p || prev.includes(x))))
  }

  const guardarTicks = async (restablecer: boolean) => {
    if (!usuarioTicks) return
    setTicksGuardando(true)
    try {
      await guardarPermisosUsuarioApi(usuarioTicks.id, restablecer ? null : ticksSel)
      showToast(
        restablecer
          ? `Permisos de ${usuarioTicks.nombre} restablecidos según su rol`
          : `Permisos de ${usuarioTicks.nombre} guardados`,
        'success',
      )
      setUsuarioTicks(null)
    } catch (error: any) {
      showToast(error?.message || 'Error al guardar los permisos', 'error')
    } finally {
      setTicksGuardando(false)
    }
  }

  // Permisos especiales (delegaciones temporales del admin a otros
  // usuarios, p. ej. permitir a un cajero abrir mesa cuando no hay
  // mesero). Se gestiona por usuario, con un dialog dedicado.
  const [showPermEspDialog, setShowPermEspDialog] = useState(false)
  const [usuarioPermEsp, setUsuarioPermEsp] = useState<Usuario | null>(null)
  const [permEspList, setPermEspList] = useState<any[]>([])
  const [permEspLoading, setPermEspLoading] = useState(false)
  const [permEspHoras, setPermEspHoras] = useState(4)
  const [permEspTipo, setPermEspTipo] = useState<Permiso>('comandas.abrir_mesa')
  const [permEspMotivo, setPermEspMotivo] = useState('')
  const [permEspGuardando, setPermEspGuardando] = useState(false)

  const cargarPermEsp = useCallback(
    async (usuarioId: string) => {
      setPermEspLoading(true)
      try {
        const data = await getPermisosEspecialesApi({ usuario_id: usuarioId })
        setPermEspList(data)
      } catch (error: any) {
        showToast(error?.message || 'Error al cargar permisos', 'error')
      } finally {
        setPermEspLoading(false)
      }
    },
    [getPermisosEspecialesApi],
  )

  const abrirPermEsp = async (usuario: Usuario) => {
    setUsuarioPermEsp(usuario)
    setShowPermEspDialog(true)
    setPermEspHoras(4)
    setPermEspTipo('comandas.abrir_mesa')
    setPermEspMotivo('')
    await cargarPermEsp(usuario.id)
  }

  const handleOtorgarPermEsp = async () => {
    if (!usuarioPermEsp || !usuarioActual) return
    if (!esAdmin) {
      showToast('Sólo el administrador puede otorgar permisos especiales', 'error')
      return
    }
    if (!permEspHoras || permEspHoras <= 0) {
      showToast('Indica una cantidad de horas válida', 'error')
      return
    }
    setPermEspGuardando(true)
    try {
      const validoHasta = new Date(Date.now() + permEspHoras * 60 * 60 * 1000)
      await otorgarPermisoEspecialApi({
        usuario_id: usuarioPermEsp.id,
        tipo: permEspTipo,
        valido_hasta: validoHasta.toISOString(),
        motivo: permEspMotivo || null,
      })
      showToast(
        `«${ETIQUETAS_PERMISO[permEspTipo].nombre}» otorgado a ${usuarioPermEsp.nombre} por ${permEspHoras} h`,
        'success',
      )
      setPermEspMotivo('')
      await cargarPermEsp(usuarioPermEsp.id)
    } catch (error: any) {
      showToast(error?.message || 'Error al otorgar permiso', 'error')
    } finally {
      setPermEspGuardando(false)
    }
  }

  const handleRevocarPermEsp = async (id: string) => {
    if (!usuarioActual) return
    if (!esAdmin) {
      showToast('Sólo el administrador puede revocar permisos', 'error')
      return
    }
    try {
      await revocarPermisoEspecialApi({ id })
      showToast('Permiso revocado', 'success')
      if (usuarioPermEsp) await cargarPermEsp(usuarioPermEsp.id)
    } catch (error: any) {
      showToast(error?.message || 'Error al revocar permiso', 'error')
    }
  }

  const getRolBadgeColor = (rol: Rol) => {
    const colors: Record<Rol, string> = {
      administrador: 'bg-purple-600',
      admin: 'bg-purple-600',
      mesero: 'bg-blue-600',
      cocina: 'bg-orange-500 text-zinc-950',
      bar: 'bg-pink-700',
      cajero: 'bg-green-700'
    }
    return colors[rol]
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <h1 className="text-2xl font-bold text-foreground">Gestion de Usuarios</h1>
          <div className="flex gap-2">
            <Button 
              variant="outline" 
              onClick={() => {
                setPermisosEdit(permisosDescuento)
                setShowPermisosDialog(true)
              }}
            >
              <Shield className="mr-2 h-4 w-4" />
              Descuentos por rol
            </Button>
            <Button onClick={handleOpenNew} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
              <Plus className="mr-2 h-4 w-4" />
              Nuevo Usuario
            </Button>
          </div>
        </div>

        {/* Users Table */}
        <Card className="border-border bg-card">
          <CardContent className="p-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="border-border">
                    <TableHead className="text-muted-foreground">Nombre</TableHead>
                    <TableHead className="text-muted-foreground">Email</TableHead>
                    <TableHead className="text-muted-foreground">Rol</TableHead>
                    <TableHead className="text-center text-muted-foreground">Estado</TableHead>
                    <TableHead className="text-right text-muted-foreground">Acciones</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {usuarios.map((usuario) => (
                    <TableRow key={usuario.id} className="border-border">
                      <TableCell className="font-medium text-foreground">
                        {usuario.nombre}
                        {usuario.bloqueadoHasta && usuario.bloqueadoHasta > Date.now() && (
                          <Badge
                            className="ml-2 bg-red-700 text-white"
                            title="Demasiados PIN fallidos"
                          >
                            Bloqueado hasta{' '}
                            {new Date(usuario.bloqueadoHasta).toLocaleTimeString('es-CL', {
                              hour: '2-digit',
                              minute: '2-digit',
                              timeZone: 'America/Santiago',
                            })}
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{usuario.email}</TableCell>
                      <TableCell>
                        <div className="flex flex-wrap items-center gap-1">
                          <Badge className={cn('text-white', getRolBadgeColor(usuario.rol))}>
                            {getRolLabel(usuario.rol)}
                          </Badge>
                          {usuario.permisos && !esRolAdmin(usuario.rol, usuario.roles_adicionales) && (
                            <Badge variant="outline" className="text-xs" title="Permisos marcados a mano (no los de su rol)">
                              Permisos personalizados
                            </Badge>
                          )}
                          {(usuario.roles_adicionales || []).map((r) => (
                            <Badge
                              key={r}
                              variant="outline"
                              className={cn(
                                'border-dashed text-xs',
                                getRolBadgeColor(r as Rol).split(' ')[0].replace('bg-', 'border-').replace('-500', '-500/60').replace('-600', '-600/60').replace('-700', '-700/60'),
                              )}
                              title="Rol adicional permanente"
                            >
                              + {getRolLabel(r as Rol)}
                            </Badge>
                          ))}
                        </div>
                      </TableCell>
                      <TableCell className="text-center">
                        <Button aria-label={`${usuario.activo ? "Desactivar" : "Activar"} a ${usuario.nombre}`}
                          variant="ghost"
                          size="sm"
                          onClick={() => handleToggleActivo(usuario)}
                          disabled={usuario.id === state.usuarioActual?.id}
                        >
                          {usuario.activo ? (
                            <UserCheck className="h-5 w-5 text-green-500" />
                          ) : (
                            <UserX className="h-5 w-5 text-red-500" />
                          )}
                        </Button>
                      </TableCell>
                      <TableCell className="text-right">
                        <div className="flex justify-end gap-2">
                          {/* Permisos especiales (vigencias temporales,
                              p. ej. cajero con apertura de mesa). Sólo
                              tiene sentido para roles distintos a
                              admin/administrador. */}
                          {esAdmin &&
                            usuario.bloqueadoHasta &&
                            usuario.bloqueadoHasta > Date.now() && (
                              <Button
                                variant="outline"
                                size="sm"
                                className="border-red-500/60 text-red-500 hover:text-red-400"
                                title="Quitar el bloqueo por PIN fallidos"
                                disabled={desbloqueando === usuario.id}
                                onClick={() => handleDesbloquear(usuario)}
                              >
                                <LockOpen className="mr-1 h-4 w-4" />
                                Desbloquear
                              </Button>
                            )}
                          {esAdmin && !esRolAdmin(usuario.rol, usuario.roles_adicionales) && (
                            <Button
                              variant="ghost"
                              size="icon"
                              aria-label={`Permisos de ${usuario.nombre}`}
                              title="Permisos: menús y acciones"
                              onClick={() => abrirTicks(usuario)}
                            >
                              <ListChecks className="h-4 w-4 text-sky-400" />
                            </Button>
                          )}
                          {esAdmin &&
                            usuario.rol !== 'admin' &&
                            usuario.rol !== 'administrador' && (
                              <Button
                                variant="ghost"
                                size="icon"
                                aria-label={`Permisos temporales de ${usuario.nombre}`}
                                title="Permisos temporales"
                                onClick={() => abrirPermEsp(usuario)}
                              >
                                <KeyRound className="h-4 w-4 text-amber-500" />
                              </Button>
                            )}
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Editar a ${usuario.nombre}`}
                            onClick={() => handleEdit(usuario)}
                          >
                            <Edit className="h-4 w-4" />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="text-red-500 hover:text-red-400"
                            aria-label={`Eliminar a ${usuario.nombre}`}
                            onClick={() => handleDelete(usuario.id)}
                            disabled={usuario.id === state.usuarioActual?.id}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          </CardContent>
        </Card>

        {/* Permisos Summary */}
        <Card className="mt-6 border-border bg-card">
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-foreground">
              <Shield className="h-5 w-5 text-amber-500" />
              Permisos de Descuento por Rol
            </CardTitle>
          </CardHeader>
          <CardContent>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
              {(Object.keys(permisosDescuento) as Rol[]).map((rol) => {
                const permisos = permisosDescuento[rol]
                return (
                  <div key={rol} className="rounded-lg border border-border p-4">
                    <div className="flex items-center justify-between">
                      <Badge className={cn('text-white', getRolBadgeColor(rol))}>
                        {getRolLabel(rol)}
                      </Badge>
                      {permisos.puede ? (
                        <Badge variant="outline" className="border-green-500 text-green-500">
                          Puede aplicar
                        </Badge>
                      ) : (
                        <Badge variant="outline" className="border-red-500 text-red-500">
                          No puede
                        </Badge>
                      )}
                    </div>
                    {permisos.puede && (
                      <div className="mt-2 space-y-1 text-sm text-muted-foreground">
                        <p>Límite máximo: {permisos.limiteMax}%</p>
                        <p>Requiere motivo: {permisos.requiereMotivo ? 'Sí' : 'No'}</p>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
          </CardContent>
        </Card>

        {/* Dialog for New/Edit User */}
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogContent className="border-border bg-card">
            <DialogHeader>
              <DialogTitle className="text-foreground">
                {editingUsuario ? 'Editar Usuario' : 'Nuevo Usuario'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <label htmlFor="usuario-nombre" className="text-sm text-muted-foreground">Nombre</label>
                <Input id="usuario-nombre"
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  className="border-border bg-muted"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="usuario-email" className="text-sm text-muted-foreground">Email</label>
                <Input id="usuario-email"
                  type="email"
                  value={formData.email}
                  onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                  className="border-border bg-muted"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="usuario-pin" className="text-sm text-muted-foreground">
                  PIN {editingUsuario && '(dejar vacío para mantener el actual)'}
                </label>
                <Input id="usuario-pin"
                  type="password"
                  value={formData.pin}
                  onChange={(e) => setFormData({ ...formData, pin: e.target.value.replace(/\D/g, '') })}
                  placeholder="••••"
                  maxLength={6}
                  className="border-border bg-muted"
                />
              </div>
              {editingUsuario && editingUsuario.id === usuarioActual?.id && formData.pin && (
                <div className="space-y-2">
                  <label htmlFor="usuario-tu-pin-actual-obligatorio" className="text-sm text-muted-foreground">
                    Tu PIN actual (obligatorio para cambiar tu propio PIN)
                  </label>
                  <Input id="usuario-tu-pin-actual-obligatorio"
                    type="password"
                    value={formData.pinActual}
                    onChange={(e) => setFormData({ ...formData, pinActual: e.target.value.replace(/\D/g, '') })}
                    placeholder="••••"
                    maxLength={8}
                    autoComplete="off"
                    className="border-border bg-muted"
                  />
                </div>
              )}
              <div className="space-y-2">
                <label htmlFor="usuario-rol-principal" className="text-sm text-muted-foreground">Rol principal</label>
                <Select
                  value={formData.rol}
                  onValueChange={(v) => setFormData({ ...formData, rol: v as Rol })}
                >
                  <SelectTrigger id="usuario-rol-principal" className="border-border bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="administrador">Administrador</SelectItem>
                    <SelectItem value="mesero">Mesero</SelectItem>
                    <SelectItem value="cocina">Cocina</SelectItem>
                    <SelectItem value="bar">Bar</SelectItem>
                    <SelectItem value="cajero">Cajero</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Sesión 29: los roles adicionales se reemplazaron por los ticks de permisos (botón «Permisos» de cada
                  usuario). Lo que ya tuviera guardado se conserva y suma a sus permisos "según rol". */}

              <div className="flex items-center justify-between rounded-lg bg-muted p-4">
                <span className="text-sm text-foreground">Usuario Activo</span>
                <Switch
                  aria-label="Usuario activo"
                  checked={formData.activo}
                  onCheckedChange={(v) => setFormData({ ...formData, activo: v })}
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowDialog(false)}>
                Cancelar
              </Button>
              <Button onClick={handleSave} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
                {editingUsuario ? 'Guardar' : 'Crear'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Dialog for Discount Permissions */}
        <Dialog open={showPermisosDialog} onOpenChange={setShowPermisosDialog}>
          <DialogContent className="max-h-[90vh] overflow-auto border-border bg-card sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-foreground">
                Permisos de Descuento por Rol
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-6 py-4">
              {(Object.keys(permisosEdit) as Rol[]).map((rol) => {
                const permisos = permisosEdit[rol]
                return (
                  <div key={rol} className="rounded-lg border border-border p-4">
                    <div className="mb-4 flex items-center justify-between">
                      <Badge className={cn('text-white', getRolBadgeColor(rol))}>
                        {getRolLabel(rol)}
                      </Badge>
                      <Switch
                        aria-label={`${getRolLabel(rol)}: puede dar descuentos`}
                        checked={permisos.puede}
                        onCheckedChange={(v) => setPermisosEdit({
                          ...permisosEdit,
                          [rol]: { ...permisos, puede: v }
                        })}
                      />
                    </div>
                    {permisos.puede && (
                      <div className="space-y-4">
                        <div>
                          <div className="mb-2 block text-sm text-muted-foreground">
                            Límite máximo: {permisos.limiteMax}%
                          </div>
                          <Slider
                            aria-label={`Límite máximo de descuento, ${getRolLabel(rol)}`}
                            value={[permisos.limiteMax]}
                            onValueChange={([v]) => setPermisosEdit({
                              ...permisosEdit,
                              [rol]: { ...permisos, limiteMax: v }
                            })}
                            max={100}
                            step={5}
                            className="w-full"
                          />
                        </div>
                        <div className="flex items-center justify-between">
                          <span className="text-sm text-muted-foreground">Requiere motivo</span>
                          <Switch
                            aria-label={`${getRolLabel(rol)}: requiere motivo`}
                            checked={permisos.requiereMotivo}
                            onCheckedChange={(v) => setPermisosEdit({
                              ...permisosEdit,
                              [rol]: { ...permisos, requiereMotivo: v }
                            })}
                          />
                        </div>
                      </div>
                    )}
                  </div>
                )
              })}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowPermisosDialog(false)}>
                Cancelar
              </Button>
              <Button onClick={handleSavePermisos} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
                Guardar Permisos
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Permisos especiales (delegación temporal). El admin puede dar
            a cajeros (u otros roles) capacidades que normalmente no
            tienen, con vigencia limitada en horas. */}
        {/* Sesión 29: permisos por usuario (ticks). */}
        <Dialog open={!!usuarioTicks} onOpenChange={(abierto) => !abierto && setUsuarioTicks(null)}>
          <DialogContent className="max-h-[90vh] overflow-y-auto border-border bg-card sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="text-foreground">
                Permisos de {usuarioTicks?.nombre}
                {usuarioTicks && (
                  <span className="ml-2 align-middle text-xs font-normal text-muted-foreground">
                    {usuarioTicks.permisos ? 'Personalizados' : 'Según su rol (' + getRolLabel(usuarioTicks.rol) + ')'}
                  </span>
                )}
              </DialogTitle>
            </DialogHeader>
            <p className="text-sm text-muted-foreground">
              Marca qué menús ve y qué puede hacer. Rige en su próxima acción, sin volver a ingresar. Usuarios,
              Configuración y Finanzas son solo del administrador.
            </p>
            {([
              ['Menús', PERMISOS_MENU],
              ['Acciones', PERMISOS_ACCION],
            ] as const).map(([titulo, lista]) => (
              <fieldset key={titulo} className="space-y-2 rounded-lg border border-border bg-muted/30 p-3">
                <legend className="px-1 text-sm font-semibold text-foreground">{titulo}</legend>
                <div className="grid gap-2 sm:grid-cols-2">
                  {lista.map((p) => (
                    <label
                      key={p}
                      className="flex cursor-pointer items-start gap-2 rounded-md border border-border bg-muted/40 p-2 text-sm"
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={ticksSel.includes(p)}
                        onChange={() => alternarTick(p)}
                      />
                      <span>
                        <span className="block font-medium text-foreground">{ETIQUETAS_PERMISO[p].nombre}</span>
                        <span className="block text-xs text-muted-foreground">{ETIQUETAS_PERMISO[p].detalle}</span>
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            ))}
            <DialogFooter className="flex-wrap gap-2">
              <Button
                variant="outline"
                disabled={ticksGuardando || !usuarioTicks?.permisos}
                onClick={() => guardarTicks(true)}
                title={usuarioTicks?.permisos ? undefined : 'Ya está según su rol'}
              >
                Restablecer según rol
              </Button>
              <Button variant="outline" onClick={() => setUsuarioTicks(null)}>
                Cancelar
              </Button>
              <Button
                disabled={ticksGuardando}
                onClick={() => guardarTicks(false)}
                className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
              >
                {ticksGuardando ? 'Guardando…' : 'Guardar'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        <Dialog open={showPermEspDialog} onOpenChange={setShowPermEspDialog}>
          <DialogContent className="max-h-[90vh] overflow-auto border-border bg-card sm:max-w-lg">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-foreground">
                <KeyRound className="h-5 w-5 text-amber-500" />
                Permisos temporales
                {usuarioPermEsp && (
                  <span className="text-sm font-normal text-muted-foreground">
                    — {usuarioPermEsp.nombre}
                  </span>
                )}
              </DialogTitle>
            </DialogHeader>

            <div className="space-y-4 py-2">
              {/* Otorgar un nuevo permiso */}
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="mb-2 text-sm font-semibold text-foreground">
                  Otorgar un permiso por un tiempo
                </p>
                <p className="mb-3 text-xs text-muted-foreground">
                  Se suma a sus permisos marcados (p. ej. «Caja» hasta el cierre del turno). Pasada la vigencia,
                  el permiso se desactiva solo.
                </p>
                <div className="mb-3 space-y-1">
                  <label htmlFor="usuario-permiso-temporal" className="text-xs text-muted-foreground">
                    Permiso
                  </label>
                  <Select value={permEspTipo} onValueChange={(v) => setPermEspTipo(v as Permiso)}>
                    <SelectTrigger id="usuario-permiso-temporal" className="border-border bg-muted">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {PERMISOS.map((p) => (
                        <SelectItem key={p} value={p}>
                          {(PERMISOS_MENU as readonly string[]).includes(p) ? 'Menú: ' : ''}
                          {ETIQUETAS_PERMISO[p].nombre}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label htmlFor="usuario-vigencia-horas" className="text-xs text-muted-foreground">
                      Vigencia (horas)
                    </label>
                    <Input id="usuario-vigencia-horas"
                      type="number"
                      min={1}
                      max={720}
                      value={permEspHoras}
                      onChange={(e) =>
                        setPermEspHoras(parseInt(e.target.value, 10) || 0)
                      }
                      className="border-border bg-muted"
                    />
                  </div>
                  <div className="space-y-1">
                    <label htmlFor="usuario-motivo-opcional" className="text-xs text-muted-foreground">
                      Motivo (opcional)
                    </label>
                    <Input id="usuario-motivo-opcional"
                      value={permEspMotivo}
                      onChange={(e) => setPermEspMotivo(e.target.value)}
                      placeholder="Ej: cubre turno"
                      className="border-border bg-muted"
                    />
                  </div>
                </div>
                <div className="mt-3 flex justify-end">
                  <Button
                    size="sm"
                    disabled={permEspGuardando || !esAdmin}
                    onClick={handleOtorgarPermEsp}
                    className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
                  >
                    {permEspGuardando ? 'Otorgando…' : 'Otorgar'}
                  </Button>
                </div>
              </div>

              {/* Historial / vigentes */}
              <div>
                <p className="mb-2 text-sm font-semibold text-foreground">
                  Permisos del usuario
                </p>
                {permEspLoading ? (
                  <p className="text-sm text-muted-foreground">Cargando…</p>
                ) : permEspList.length === 0 ? (
                  <p className="text-sm text-muted-foreground">
                    Este usuario no tiene permisos registrados.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {permEspList.map((p) => {
                      const validoHasta = new Date(p.valido_hasta).getTime()
                      const vigente = !p.revocado && validoHasta > Date.now()
                      return (
                        <div
                          key={p.id}
                          className={cn(
                            'rounded-lg border p-3 text-sm',
                            vigente
                              ? 'border-emerald-700/40 bg-emerald-700/5'
                              : 'border-border bg-muted/40 opacity-80',
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <p className="font-semibold text-foreground">
                                {(() => {
                                  const permiso = permisoDeTemporal(p.tipo)
                                  return permiso ? ETIQUETAS_PERMISO[permiso].nombre : p.tipo
                                })()}
                              </p>
                              <p className="text-xs text-muted-foreground">
                                Vence{' '}
                                {new Date(p.valido_hasta).toLocaleString()}
                              </p>
                              {p.motivo && (
                                <p className="text-xs italic text-muted-foreground">
                                  "{p.motivo}"
                                </p>
                              )}
                              {p.otorgado_por_nombre && (
                                <p className="text-xs text-muted-foreground">
                                  Otorgado por {p.otorgado_por_nombre}
                                </p>
                              )}
                              {p.revocado && (
                                <p className="text-xs text-rose-500">
                                  Revocado
                                  {p.revocado_por_nombre
                                    ? ` por ${p.revocado_por_nombre}`
                                    : ''}
                                </p>
                              )}
                              {!p.revocado && validoHasta <= Date.now() && (
                                <p className="text-xs text-zinc-500">
                                  Expirado
                                </p>
                              )}
                            </div>
                            <div className="text-right">
                              {vigente ? (
                                <Badge className="bg-emerald-700 text-white">
                                  Vigente
                                </Badge>
                              ) : (
                                <Badge variant="outline">Inactivo</Badge>
                              )}
                              {vigente && esAdmin && (
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  className="mt-2 text-rose-500 hover:text-rose-400"
                                  onClick={() => handleRevocarPermEsp(p.id)}
                                >
                                  <Ban className="mr-1 h-3 w-3" />
                                  Revocar
                                </Button>
                              )}
                            </div>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setShowPermEspDialog(false)}>
                Cerrar
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  )
}
