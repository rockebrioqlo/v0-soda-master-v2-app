'use client'

import { useState } from 'react'
import { useApp } from '@/lib/app-context'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Textarea } from '@/components/ui/textarea'
import { Checkbox } from '@/components/ui/checkbox'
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
import { cn } from '@/lib/utils'
import { getEstadoMesaColor, getEstadoMesaLabel } from '@/lib/helpers'
import { Plus, Users, Edit, Trash2, ShoppingCart, AlertTriangle, CheckCircle2, Link2, Unlink, Hand } from 'lucide-react'
import { showToast } from '@/components/toast'
import { Mesa, EstadoMesa } from '@/lib/types'

export function MesasPage() {
  const {
    state,
    navigateToPOS,
    updateMesa,
    updateOrden,
    crearMesaApi,
    eliminarMesaApi,
    fusionarMesas,
    separarMesas,
    tienePermiso,
  } = useApp()
  const { mesas, comandas, usuarioActual } = state

  const esAdmin =
    !!usuarioActual &&
    (['administrador', 'admin'].includes(usuarioActual.rol) ||
      (usuarioActual.roles_adicionales || []).some((r) => r === 'admin' || r === 'administrador'))
  // Sesión 29: crear, editar y borrar mesas, y fusionar, separar y marcar ocupada a mano, son permisos por
  // usuario (el servidor los revisa igual). Forzar la liberación cancelando la comanda sigue siendo del admin.
  const puedeAdministrarMesas = tienePermiso('mesas.administrar')
  const puedeFusionar = tienePermiso('mesas.fusionar')

  const [showDialog, setShowDialog] = useState(false)
  const [editingMesa, setEditingMesa] = useState<Mesa | null>(null)
  const [formData, setFormData] = useState({
    nombre: '',
    capacidad: '4',
    estado: 'libre' as EstadoMesa
  })

  // Override admin para forzar libre con comanda activa
  const [overrideMesa, setOverrideMesa] = useState<Mesa | null>(null)
  const [overrideMotivo, setOverrideMotivo] = useState('')
  const [overrideTrabajando, setOverrideTrabajando] = useState(false)

  // Sesión 32 (W5): fusión de mesas (mesón). Salón (mesero, cajero y admin) fusiona y separa; el servidor decide la
  // mesa principal y rechaza con 409 lo que no se puede (dos comandas, fusión con comanda activa).
  const [showFusion, setShowFusion] = useState(false)
  const [seleccionFusion, setSeleccionFusion] = useState<string[]>([])
  const [fusionTrabajando, setFusionTrabajando] = useState(false)

  const getComandaActiva = (mesaId: string) => {
    return comandas.find(
      c =>
        c.mesaId === mesaId &&
        !['pagado', 'cancelado', 'perdida'].includes(c.estado) &&
        c.items.length > 0
    )
  }

  // Comanda más reciente de la mesa, sin importar si está pagada/cancelada.
  // Sirve para mostrar el hint "Pagada — esperando liberar" cuando la mesa
  // sigue ocupada después del cobro.
  const getUltimaComanda = (mesaId: string) => {
    return comandas
      .filter((c) => c.mesaId === mesaId)
      .sort((a, b) => b.creadoAt - a.creadoAt)[0]
  }

  const handleOpenNew = () => {
    setEditingMesa(null)
    setFormData({ nombre: '', capacidad: '4', estado: 'libre' })
    setShowDialog(true)
  }

  const handleEdit = (mesa: Mesa) => {
    setEditingMesa(mesa)
    setFormData({
      nombre: mesa.nombre,
      capacidad: mesa.capacidad.toString(),
      estado: mesa.estado
    })
    setShowDialog(true)
  }

  const handleDelete = async (mesaId: string) => {
    const comanda = getComandaActiva(mesaId)
    if (comanda) {
      showToast('No se puede eliminar una mesa con comanda activa', 'error')
      return
    }
    try {
      await eliminarMesaApi(mesaId)
      showToast('Mesa eliminada', 'success')
    } catch (error: any) {
      showToast(error?.message || 'Error al eliminar mesa', 'error')
    }
  }

  const handleSave = async () => {
    if (!formData.nombre.trim()) {
      showToast('El nombre es requerido', 'error')
      return
    }

    try {
      if (editingMesa) {
        // Sesión 15 (#23): también se guarda el nombre. Solo se envía lo que cambió (el servidor rechaza un nombre
        // repetido con 409 y no deja pasar a libre una mesa con comanda activa).
        const cambios: { nombre?: string; capacidad?: number; estado?: EstadoMesa } = {}
        const nombre = formData.nombre.trim()
        if (nombre !== editingMesa.nombre) cambios.nombre = nombre
        const capacidad = parseInt(formData.capacidad)
        if (capacidad !== editingMesa.capacidad) cambios.capacidad = capacidad
        if (formData.estado !== editingMesa.estado) cambios.estado = formData.estado
        if (Object.keys(cambios).length > 0) await updateMesa(editingMesa.id, cambios)
        showToast('Mesa actualizada', 'success')
      } else {
        await crearMesaApi({
          nombre: formData.nombre,
          capacidad: parseInt(formData.capacidad),
          estado: formData.estado,
        })
        showToast('Mesa creada', 'success')
      }

      setShowDialog(false)
    } catch (error: any) {
      showToast(error?.message || 'Error al guardar mesa', 'error')
    }
  }

  const mesaPrincipalDe = (mesa: Mesa) =>
    mesa.fusionada_con ? mesas.find((m) => m.id === mesa.fusionada_con) : undefined

  const secundariasDe = (mesa: Mesa) => mesas.filter((m) => m.fusionada_con === mesa.id)

  const handleOpenFusion = () => {
    setSeleccionFusion([])
    setShowFusion(true)
  }

  const toggleSeleccionFusion = (mesaId: string, marcada: boolean) => {
    setSeleccionFusion((prev) => (marcada ? [...prev, mesaId] : prev.filter((id) => id !== mesaId)))
  }

  const mesasConComandaSeleccionadas = seleccionFusion.filter((id) => !!getComandaActiva(id)).length

  const handleConfirmFusion = async () => {
    if (fusionTrabajando || seleccionFusion.length < 2 || mesasConComandaSeleccionadas > 1) return
    setFusionTrabajando(true)
    try {
      await fusionarMesas(seleccionFusion)
      showToast('Mesas fusionadas', 'success')
      setShowFusion(false)
      setSeleccionFusion([])
    } catch (error: any) {
      showToast(error?.message || 'No se pudo fusionar las mesas', 'error')
    } finally {
      setFusionTrabajando(false)
    }
  }

  const handleSeparar = async (mesa: Mesa) => {
    try {
      await separarMesas(mesa.id)
      showToast('Fusión separada: las mesas quedaron libres', 'success')
    } catch (error: any) {
      showToast(error?.message || 'No se pudo separar la fusión', 'error')
    }
  }

  const handleMesaClick = (mesaClic: Mesa) => {
    // Una mesa secundaria de una fusión lleva al POS de la mesa principal (la comanda vive allí).
    const mesa = mesaPrincipalDe(mesaClic) ?? mesaClic
    if (mesa.estado === 'ocupada') {
      const comanda = getComandaActiva(mesa.id)
      if (comanda) {
        navigateToPOS(mesa.id, comanda.id)
      } else {
        navigateToPOS(mesa.id)
      }
    } else if (mesa.estado === 'libre') {
      // Start new order for this table
      navigateToPOS(mesa.id)
    }
  }

  const handleChangeEstado = async (mesa: Mesa, nuevoEstado: EstadoMesa) => {
    const comanda = getComandaActiva(mesa.id)

    if (mesa.fusionada_con || mesa.fusion_principal) {
      if (nuevoEstado !== 'ocupada') {
        showToast('La mesa está fusionada: usa «Separar» para liberarla o reservarla.', 'error')
      }
      return
    }

    if (mesa.estado === 'ocupada' && nuevoEstado === 'libre' && comanda) {
      if (esAdmin) {
        // Admin puede forzar la liberación: se abre un diálogo de motivo
        // y al confirmar la comanda se cancela y la mesa queda libre.
        setOverrideMesa(mesa)
        setOverrideMotivo('')
        return
      }
      showToast(
        'No se puede liberar: la comanda no ha sido pagada. Pide a un administrador que lo autorice.',
        'error',
      )
      return
    }

    try {
      await updateMesa(mesa.id, { estado: nuevoEstado })
      showToast(`${mesa.nombre} ahora está ${getEstadoMesaLabel(nuevoEstado).toLowerCase()}`, 'success')
    } catch (error: any) {
      // F56: el servidor no libera una mesa con comanda activa; el mensaje explica qué hacer.
      showToast(error?.message || 'No se pudo cambiar el estado de la mesa', 'error')
    }
  }

  const handleConfirmOverride = async () => {
    if (!overrideMesa || overrideTrabajando) return
    const motivo = overrideMotivo.trim()
    if (!motivo) {
      showToast('Ingresa el motivo de la liberación forzada', 'error')
      return
    }
    setOverrideTrabajando(true)
    try {
      const comanda = getComandaActiva(overrideMesa.id)
      if (comanda) {
        // La comanda se marca como cancelada con la nota del motivo, para
        // que quede trazabilidad de la pérdida (mesero/admin puede generar
        // una merma desde la pantalla correspondiente si corresponde).
        const nota = `[LIBERACIÓN FORZADA por ${usuarioActual?.nombre || 'admin'}] ${motivo}`
        await updateOrden(comanda.id, { estado: 'cancelado', notas: nota })
      }
      await updateMesa(overrideMesa.id, { estado: 'libre' })
      showToast(`${overrideMesa.nombre} liberada (forzada por admin)`, 'success')
      setOverrideMesa(null)
      setOverrideMotivo('')
    } catch (error: any) {
      showToast(error?.message || 'Error al liberar mesa', 'error')
    } finally {
      setOverrideTrabajando(false)
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-bold text-foreground">Gestion de Mesas</h1>
        {/* Crear y borrar mesas exige `mesas.administrar` y fusionar `mesas.fusionar` (sesión 29; el servidor
            responde 403 sin el permiso), así que no se muestran a quien no los tiene. */}
        <div className="flex flex-wrap items-center gap-2">
          {puedeFusionar && (
            <Button variant="outline" onClick={handleOpenFusion}>
              <Link2 className="mr-2 h-4 w-4" />
              Fusionar mesas
            </Button>
          )}
          {puedeAdministrarMesas && (
            <Button onClick={handleOpenNew} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
              <Plus className="mr-2 h-4 w-4" />
              Nueva Mesa
            </Button>
          )}
        </div>
      </div>

        {/* Legend */}
        <div className="mb-6 flex flex-wrap gap-4">
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-green-500" />
            <span className="text-sm text-muted-foreground">Libre</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-red-500" />
            <span className="text-sm text-muted-foreground">Ocupada</span>
          </div>
          <div className="flex items-center gap-2">
            <span className="h-3 w-3 rounded-full bg-yellow-500" />
            <span className="text-sm text-muted-foreground">Reservada</span>
          </div>
        </div>

        {/* Mesas Grid */}
        <div className="grid gap-3 grid-cols-2 md:gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
          {mesas.map((mesa) => {
            const comandaActiva = getComandaActiva(mesa.id)
            const ultimaComanda = getUltimaComanda(mesa.id)
            // Mesa ocupada SIN comanda activa: la última comanda quedó cerrada
            // (pagada o perro muerto) y la mesa espera liberación manual.
            // Sesión 32 (W5): el servidor trae `ultima_orden_estado`; al recargar la pantalla las órdenes pagadas ya no están en
            // memoria y la mesa 1 aparecía como una «Ocupada» cualquiera. Una mesa de una fusión no usa estas leyendas.
            const enFusion = !!mesa.fusionada_con || !!mesa.fusion_principal
            const ultimoEstado = ultimaComanda?.estado ?? mesa.ultima_orden_estado
            const pagadaEsperandoLiberar =
              mesa.estado === 'ocupada' &&
              !enFusion &&
              !comandaActiva &&
              ultimoEstado === 'pagado'
            const perdidaEsperandoLiberar =
              mesa.estado === 'ocupada' &&
              !enFusion &&
              !comandaActiva &&
              ultimoEstado === 'perdida'
            const ocupadaSinComanda =
              mesa.estado === 'ocupada' &&
              !enFusion &&
              !comandaActiva &&
              !pagadaEsperandoLiberar &&
              !perdidaEsperandoLiberar
            const principalDeEsta = mesaPrincipalDe(mesa)
            const secundarias = secundariasDe(mesa)
            return (
              <Card
                key={mesa.id}
                className={cn(
                  'relative cursor-pointer border-2 transition-all hover:scale-[1.02] min-h-[100px]',
                  mesa.estado === 'libre' && 'border-green-500/50 bg-green-500/10',
                  mesa.estado === 'ocupada' &&
                    !pagadaEsperandoLiberar &&
                    !perdidaEsperandoLiberar &&
                    'border-red-500/50 bg-red-500/10',
                  mesa.estado === 'ocupada' && pagadaEsperandoLiberar && 'border-blue-500/50 bg-blue-500/10',
                  mesa.estado === 'ocupada' && perdidaEsperandoLiberar && 'border-rose-700/60 bg-rose-700/10',
                  mesa.estado === 'reservada' && 'border-yellow-500/50 bg-yellow-500/10'
                )}
              >
                <CardHeader className="pb-2">
                  <div className="flex items-center justify-between gap-2">
                    {/* Sesión 21a (K2, #1): el título es el botón y su ::after cubre toda la tarjeta; el Select y los
                        botones de abajo van encima (z-10), así que no quedan botones dentro de botones. */}
                    <CardTitle className="text-lg font-bold text-foreground">
                      <button
                        type="button"
                        onClick={() => handleMesaClick(mesa)}
                        className="text-left after:absolute after:inset-0 after:rounded-xl focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-amber-500"
                      >
                        {mesa.nombre}
                      </button>
                    </CardTitle>
                    <span className={cn('rounded-full px-2 py-1 text-[10px] font-medium md:text-xs', getEstadoMesaColor(mesa.estado))}>
                      {getEstadoMesaLabel(mesa.estado)}
                    </span>
                  </div>
                </CardHeader>
                <CardContent>
                  <div className="flex items-center gap-2 text-muted-foreground">
                    <Users className="h-4 w-4" />
                    <span className="text-sm">Capacidad: {mesa.capacidad}</span>
                  </div>

                  {comandaActiva && (
                    <div className="mt-2 flex items-center gap-2 text-amber-500">
                      <ShoppingCart className="h-4 w-4" />
                      <span className="text-sm">Comanda activa ({comandaActiva.items.length} items)</span>
                    </div>
                  )}

                  {principalDeEsta && (
                    <div className="mt-2 flex items-center gap-2 text-sky-400">
                      <Link2 className="h-4 w-4" />
                      <span className="text-sm">Fusionada con {principalDeEsta.nombre}</span>
                    </div>
                  )}

                  {secundarias.length > 0 && (
                    <div className="mt-2 flex items-center gap-2 text-sky-400">
                      <Link2 className="h-4 w-4" />
                      <span className="text-sm">Mesón: {secundarias.map((m) => m.nombre).join(', ')}</span>
                    </div>
                  )}

                  {ocupadaSinComanda && (
                    <div className="mt-2 flex items-center gap-2 text-red-400">
                      <Hand className="h-4 w-4" />
                      <span className="text-sm">Ocupada sin comanda (marcada a mano)</span>
                    </div>
                  )}

                  {pagadaEsperandoLiberar && (
                    <div className="mt-2 flex items-center gap-2 text-blue-500">
                      <CheckCircle2 className="h-4 w-4" />
                      <span className="text-sm">Pagada — listo para liberar</span>
                    </div>
                  )}

                  {perdidaEsperandoLiberar && (
                    <div className="mt-2 flex items-center gap-2 text-rose-400">
                      <AlertTriangle className="h-4 w-4" />
                      <span className="text-sm">Perro muerto — lista para liberar</span>
                    </div>
                  )}

                  <div className="relative z-10 mt-4 flex gap-2">
                    {enFusion ? (
                      puedeFusionar && (
                      <Button
                        variant="outline"
                        size="sm"
                        aria-label={`Separar la fusión de ${mesa.nombre}`}
                        className="h-8 flex-1 text-xs"
                        onClick={() => handleSeparar(mesa)}
                      >
                        <Unlink className="mr-1 h-3.5 w-3.5" />
                        Separar
                      </Button>
                      )
                    ) : (
                    <Select
                      value={mesa.estado}
                      onValueChange={(value) => handleChangeEstado(mesa, value as EstadoMesa)}
                    >
                      <SelectTrigger aria-label={`Estado de ${mesa.nombre}`} className="h-8 flex-1 border-border bg-muted text-xs">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="libre">Libre</SelectItem>
                        {(puedeFusionar || mesa.estado === 'ocupada') && (
                          <SelectItem value="ocupada">Ocupada</SelectItem>
                        )}
                        <SelectItem value="reservada">Reservada</SelectItem>
                      </SelectContent>
                    </Select>
                    )}
                    {puedeAdministrarMesas && (
                      <Button aria-label={`Editar ${mesa.nombre}`}
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8"
                        onClick={() => handleEdit(mesa)}
                      >
                        <Edit className="h-4 w-4" />
                      </Button>
                    )}
                    {puedeAdministrarMesas && (
                      <Button aria-label={`Eliminar ${mesa.nombre}`}
                        variant="ghost"
                        size="icon"
                        className="h-8 w-8 text-red-500 hover:text-red-400"
                        onClick={() => handleDelete(mesa.id)}
                      >
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    )}
                  </div>
                </CardContent>
              </Card>
            )
          })}
        </div>

        {/* Dialog for New/Edit Mesa */}
        <Dialog open={showDialog} onOpenChange={setShowDialog}>
          <DialogContent className="border-border bg-card">
            <DialogHeader>
              <DialogTitle className="text-foreground">
                {editingMesa ? 'Editar Mesa' : 'Nueva Mesa'}
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="space-y-2">
                <label htmlFor="mesa-nombre" className="text-sm text-muted-foreground">Nombre</label>
                <Input id="mesa-nombre"
                  value={formData.nombre}
                  onChange={(e) => setFormData({ ...formData, nombre: e.target.value })}
                  placeholder="Ej: Mesa 6"
                  className="border-border bg-muted"
                />
              </div>
              <div className="space-y-2">
                <label htmlFor="mesa-capacidad" className="text-sm text-muted-foreground">Capacidad</label>
                <Select
                  value={formData.capacidad}
                  onValueChange={(value) => setFormData({ ...formData, capacidad: value })}
                >
                  <SelectTrigger id="mesa-capacidad" className="border-border bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {[2, 4, 6, 8, 10, 12].map((cap) => (
                      <SelectItem key={cap} value={cap.toString()}>
                        {cap} personas
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <label htmlFor="mesa-estado-inicial" className="text-sm text-muted-foreground">Estado Inicial</label>
                <Select
                  value={formData.estado}
                  onValueChange={(value) => setFormData({ ...formData, estado: value as EstadoMesa })}
                >
                  <SelectTrigger id="mesa-estado-inicial" className="border-border bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="libre">Libre</SelectItem>
                    <SelectItem value="ocupada">Ocupada</SelectItem>
                    <SelectItem value="reservada">Reservada</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowDialog(false)}>
                Cancelar
              </Button>
              <Button onClick={handleSave} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
                {editingMesa ? 'Guardar' : 'Crear'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Sesión 32 (W5): fusionar mesas (mesón) */}
        <Dialog
          open={showFusion}
          onOpenChange={(v) => {
            if (!fusionTrabajando) setShowFusion(v)
          }}
        >
          <DialogContent className="border-border bg-card sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-foreground">
                <Link2 className="h-5 w-5 text-sky-400" />
                Fusionar mesas
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <p className="text-sm text-muted-foreground">
                Marca 2 o más mesas para juntarlas en un mesón. La comanda va en una sola mesa (la que ya la tenga): no se
                pueden fusionar mesas con comandas distintas.
              </p>
              <ul className="max-h-64 space-y-2 overflow-y-auto" aria-label="Mesas disponibles para fusionar">
                {mesas
                  .filter((m) => !m.fusionada_con && !m.fusion_principal)
                  .map((m) => {
                    const conComanda = !!getComandaActiva(m.id)
                    return (
                      <li key={m.id} className="flex items-center gap-3">
                        <Checkbox
                          id={`fusion-${m.id}`}
                          checked={seleccionFusion.includes(m.id)}
                          onCheckedChange={(v) => toggleSeleccionFusion(m.id, v === true)}
                          disabled={fusionTrabajando}
                        />
                        <label htmlFor={`fusion-${m.id}`} className="flex flex-1 items-center justify-between text-sm text-foreground">
                          <span>{m.nombre}</span>
                          <span className="text-xs text-muted-foreground">
                            {conComanda ? 'Con comanda' : getEstadoMesaLabel(m.estado)}
                          </span>
                        </label>
                      </li>
                    )
                  })}
              </ul>
              {mesasConComandaSeleccionadas > 1 && (
                <p role="alert" className="text-sm text-red-400">
                  Más de una de las mesas marcadas tiene comanda abierta. Cobra o cancela hasta que quede una sola.
                </p>
              )}
            </div>
            <DialogFooter>
              <Button variant="outline" onClick={() => setShowFusion(false)} disabled={fusionTrabajando}>
                Cancelar
              </Button>
              <Button
                onClick={handleConfirmFusion}
                disabled={fusionTrabajando || seleccionFusion.length < 2 || mesasConComandaSeleccionadas > 1}
                className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
              >
                {fusionTrabajando ? 'Fusionando…' : seleccionFusion.length >= 2 ? `Fusionar ${seleccionFusion.length} mesas` : 'Fusionar'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Override admin: forzar libre con comanda activa */}
        <Dialog
          open={!!overrideMesa}
          onOpenChange={(v) => {
            if (!v && !overrideTrabajando) {
              setOverrideMesa(null)
              setOverrideMotivo('')
            }
          }}
        >
          <DialogContent className="border-red-500/50 bg-card sm:max-w-md">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-foreground">
                <AlertTriangle className="h-5 w-5 text-red-500" />
                Liberar mesa sin pago
              </DialogTitle>
            </DialogHeader>
            <div className="space-y-3 py-2">
              <p className="text-sm text-muted-foreground">
                {overrideMesa?.nombre} tiene una comanda activa sin pagar. Al continuar:
              </p>
              <ul className="ml-4 list-disc space-y-1 text-sm text-muted-foreground">
                <li>La comanda quedará marcada como <strong>cancelada</strong> con tu motivo.</li>
                <li>La mesa pasará a <strong>libre</strong>.</li>
                <li>Esta acción queda registrada en la orden para auditoría.</li>
              </ul>
              <div>
                <label htmlFor="mesa-motivo-obligatorio" className="mb-2 block text-sm font-medium text-foreground">
                  Motivo (obligatorio)
                </label>
                <Textarea id="mesa-motivo-obligatorio"
                  value={overrideMotivo}
                  onChange={(e) => setOverrideMotivo(e.target.value)}
                  placeholder="Ej: cliente se retiró sin pagar, regalo institucional, …"
                  className="border-border bg-muted"
                  rows={3}
                  disabled={overrideTrabajando}
                />
              </div>
            </div>
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() => {
                  setOverrideMesa(null)
                  setOverrideMotivo('')
                }}
                disabled={overrideTrabajando}
              >
                Cancelar
              </Button>
              <Button
                onClick={handleConfirmOverride}
                disabled={overrideTrabajando || !overrideMotivo.trim()}
                className="bg-red-600 text-white hover:bg-red-500"
              >
                {overrideTrabajando ? 'Liberando…' : 'Confirmar liberación'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
    </div>
  )
}
