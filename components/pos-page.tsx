'use client'

import { useState, useEffect, useMemo, useRef } from 'react'
import { useApp } from '@/lib/app-context'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Checkbox } from '@/components/ui/checkbox'
import { Textarea } from '@/components/ui/textarea'
import { Badge } from '@/components/ui/badge'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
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
import { formatCurrency, generateId, getEstadoComandaColor, getEstadoComandaLabel } from '@/lib/helpers'
import { Sheet, SheetContent, SheetTitle } from '@/components/ui/sheet'
import { Plus, Minus, Trash2, Send, Printer, Percent, ChefHat, Wine, Star, ArrowLeft, Beer, GlassWater, ShoppingCart, X, Receipt, Check, Pencil, Wallet } from 'lucide-react'
import { Switch } from '@/components/ui/switch'
import { Label } from '@/components/ui/label'
import { showToast } from '@/components/toast'
import { mensajeAccionable } from '@/lib/api-error'
import { Comanda, ItemComanda, Producto, TipoDescuento } from '@/lib/types'
import {
  ingredientesEstandar as ingredientesEstandarFallback,
  quesosDisponibles as quesosFallback,
  salsasDisponibles as salsasFallback,
} from '@/lib/initial-data'
import { PrintPreviewDialog } from '@/components/print-preview-dialog'
import { DialogoEnviarCobrar, type ResultadoEnviarCobrar } from '@/components/cobro/dialogo-enviar-cobrar'
import { puedeCobrarEnPantalla } from '@/lib/cobro-cliente'
import { CATEGORIAS_BAR } from '@/lib/estaciones'
import {
  comandaToTicketItems,
  readPrintConfigFromState,
  splitComandaParaEstaciones,
  type TicketData,
} from '@/lib/print-ticket'

// ─────────────────────────────────────────────────────────
// Constants
// ─────────────────────────────────────────────────────────
const MAX_QUESOS = 1
const MAX_INGREDIENTES = 3
const MAX_SALSAS = 2

type RecetaOpcionLinea = {
  ingrediente_id: string
  ingrediente_nombre: string
  nombre_display?: string
  costo_adicional?: number
}

function opcionLabel(o: RecetaOpcionLinea) {
  return (o.nombre_display || o.ingrediente_nombre || '').trim()
}

function splitOpcionalesReceta(opcionales: RecetaOpcionLinea[]) {
  const quesos = opcionales.filter((o) => opcionLabel(o).toLowerCase().includes('queso'))
  const salsaKeys = [
    'mayonesa',
    'ketchup',
    'mostaza',
    'bbq',
    'salsa picante',
    'chimichurri',
    'cheddar',
  ]
  const salsas = opcionales.filter((o) => {
    const n = opcionLabel(o).toLowerCase()
    return salsaKeys.some((s) => n.includes(s) || n === s)
  })
  const ingredientes = opcionales.filter((o) => !quesos.includes(o) && !salsas.includes(o))
  return { quesos, ingredientes, salsas }
}

export function POSPage() {
  const {
    state,
    dispatch,
    posNavigation,
    clearPOSNavigation,
    navigateTo,
    enviarComandaApi,
    actualizarItemOrden,
    eliminarItemOrden,
    recargarOrdenes,
    crearDescuentoApi,
    getPermisosEspecialesApi,
  } = useApp()
  const { mesas, productos, comandas, usuarioActual, permisosDescuento, configuracion } = state
  const impuestoHabilitado = configuracion.impuesto_habilitado === true
  const tasaImpuesto = Number(configuracion.tasa_impuesto) || 0
  const propinasHabilitadas = configuracion.propinas_habilitadas !== false
  const propinaDefault = propinasHabilitadas ? Number(configuracion.propina_default) || 0 : 0

  const [selectedMesaId, setSelectedMesaId] = useState<string | null>(posNavigation.mesaId)
  const [currentComanda, setCurrentComanda] = useState<Comanda | null>(null)
  const [activeTab, setActiveTab] = useState('comidas')

  const [showBurgerDialog, setShowBurgerDialog] = useState(false)
  const [selectedBurger, setSelectedBurger] = useState<Producto | null>(null)
  const [burgerQuesos, setBurgerQuesos] = useState<string[]>([])
  const [burgerIngredientes, setBurgerIngredientes] = useState<string[]>([])
  const [burgerSalsas, setBurgerSalsas] = useState<string[]>([])
  const [burgerEspeciales, setBurgerEspeciales] = useState<string[]>([])
  const [burgerNotaEspecial, setBurgerNotaEspecial] = useState('')
  const [burgerRecetaLoading, setBurgerRecetaLoading] = useState(false)
  const [burgerRecetaExtras, setBurgerRecetaExtras] = useState<RecetaOpcionLinea[]>([])
  const [burgerRecetaBase, setBurgerRecetaBase] = useState<RecetaOpcionLinea[]>([])
  const [burgerOpcionesQuesos, setBurgerOpcionesQuesos] = useState<string[]>([])
  const [burgerOpcionesIngredientes, setBurgerOpcionesIngredientes] = useState<string[]>([])
  const [burgerOpcionesSalsas, setBurgerOpcionesSalsas] = useState<string[]>([])
  const [burgerExtrasReceta, setBurgerExtrasReceta] = useState<string[]>([])

  const [showItemDialog, setShowItemDialog] = useState(false)
  const [selectedItem, setSelectedItem] = useState<Producto | null>(null)
  const [itemVariante, setItemVariante] = useState('')
  const [itemNotas, setItemNotas] = useState('')
  const [itemNotaEspecial, setItemNotaEspecial] = useState('')
  const [itemEspeciales, setItemEspeciales] = useState<string[]>([])
  const [itemCantidad, setItemCantidad] = useState(1)

  // Edición de un ítem ya agregado a la comanda. Si está seteado, el
  // diálogo (burger o genérico) trabaja en "modo edición": en vez de
  // agregar un ítem nuevo, actualiza el existente. Funciona tanto para
  // ítems locales (aún no enviados) como para ítems ya en cocina/bar.
  const [editingItemId, setEditingItemId] = useState<string | null>(null)

  // Delivery widget
  const [showEntregasDialog, setShowEntregasDialog] = useState(false)
  const [entregandoIds, setEntregandoIds] = useState<Set<string>>(new Set())

  // Discount dialog
  const [showComandaDrawer, setShowComandaDrawer] = useState(false)
  const [showDescuentoDialog, setShowDescuentoDialog] = useState(false)
  // Sesión 28 (W6): botón «Enviar y Cobrar». Solo lo ven los roles que pueden cobrar (el servidor lo vuelve a comprobar).
  const [showEnviarCobrar, setShowEnviarCobrar] = useState(false)
  const copiasDiferidasRef = useRef<{ cocina: TicketData | null; bar: TicketData | null } | null>(null)
  const [descuentoTipo, setDescuentoTipo] = useState<TipoDescuento>('porcentaje')
  const [descuentoValor, setDescuentoValor] = useState('')
  const [descuentoMotivo, setDescuentoMotivo] = useState('')
  const [authPin, setAuthPin] = useState('')

  // Special ingredients from products
  const ingredientesEspeciales = useMemo(() => {
    return productos.filter(p => p.esIngredienteEspecial && p.stock > 0)
  }, [productos])

  // ─── Permiso especial de apertura para CAJERO ──────────
  // Un cajero NO puede abrir mesas/comandas por defecto. El admin puede
  // delegarle el permiso `apertura_mesa` por tiempo limitado o, mejor,
  // configurarle `mesero` como rol adicional permanente. Lo chequeamos
  // al montar el POS y refrescamos cuando cambia el usuario para
  // mostrar un aviso claro y prevenir que el cajero intente enviar a
  // cocina sin permiso (el server también lo bloquea, esto es sólo
  // para mejorar la UX).
  const rolesPos: string[] = usuarioActual
    ? [usuarioActual.rol, ...(usuarioActual.roles_adicionales || [])]
    : []
  // "Cajero puro" => sólo cajero, sin mesero/admin en sus roles
  // adicionales. Solo en ese caso pedimos permiso especial.
  const esCajero =
    usuarioActual?.rol === 'cajero' &&
    !rolesPos.some((r) => ['mesero', 'admin', 'administrador'].includes(r))
  const [permisoAperturaVigente, setPermisoAperturaVigente] = useState<boolean | null>(null)
  const [permisoAperturaInfo, setPermisoAperturaInfo] = useState<{
    valido_hasta?: string
  } | null>(null)

  useEffect(() => {
    let cancelled = false
    async function chequearPermiso() {
      if (!usuarioActual || !esCajero) {
        setPermisoAperturaVigente(null)
        setPermisoAperturaInfo(null)
        return
      }
      try {
        const permisos = await getPermisosEspecialesApi({
          usuario_id: usuarioActual.id,
          tipo: 'apertura_mesa',
          solo_vigentes: true,
        })
        if (cancelled) return
        const vigente = permisos.length > 0
        setPermisoAperturaVigente(vigente)
        setPermisoAperturaInfo(vigente ? { valido_hasta: permisos[0].valido_hasta } : null)
      } catch {
        if (!cancelled) {
          setPermisoAperturaVigente(false)
          setPermisoAperturaInfo(null)
        }
      }
    }
    chequearPermiso()
    return () => {
      cancelled = true
    }
  }, [usuarioActual, esCajero, getPermisosEspecialesApi])

  // Load or create comanda on mount
  useEffect(() => {
    if (posNavigation.comandaId) {
      const existingComanda = comandas.find(c => c.id === posNavigation.comandaId)
      if (existingComanda) {
        setCurrentComanda(existingComanda)
        setSelectedMesaId(existingComanda.mesaId)
        return
      }
    }
    if (posNavigation.mesaId) {
      setSelectedMesaId(posNavigation.mesaId)
      const existingComanda = comandas.find(
        c => c.mesaId === posNavigation.mesaId && c.estado !== 'pagado'
      )
      if (existingComanda) {
        setCurrentComanda(existingComanda)
      } else {
        const mesa = mesas.find(m => m.id === posNavigation.mesaId)
        if (mesa && usuarioActual) {
          const newComanda: Comanda = {
            id: generateId(),
            mesaId: posNavigation.mesaId,
            mesaNombre: mesa.nombre,
            usuarioId: usuarioActual.id,
            usuarioNombre: usuarioActual.nombre,
            estado: 'pendiente',
            creadoAt: Date.now(),
            items: [],
            descuento: 0,
            tipoDescuento: null,
            propina: propinaDefault,
            tipoPropina: 'porcentaje',
          }
          dispatch({ type: 'ADD_COMANDA', payload: newComanda })
          setCurrentComanda(newComanda)
        }
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [posNavigation.mesaId, posNavigation.comandaId])

  // Sync currentComanda with global state
  useEffect(() => {
    if (currentComanda) {
      const updated = comandas.find(c => c.id === currentComanda.id)
      if (updated && JSON.stringify(updated) !== JSON.stringify(currentComanda)) {
        setCurrentComanda(updated)
      }
    }
  }, [comandas, currentComanda])

  const selectedMesa = mesas.find(m => m.id === selectedMesaId)

  // ─── Product categories ───────────────────────────────
  const burgers         = productos.filter(p => p.categoria === 'burgers')
  const entradas        = productos.filter(p => p.categoria === 'entradas')
  const acompañamientos = productos.filter(p => p.categoria === 'acompañamientos' && !p.esIngredienteEspecial)
  const postres         = productos.filter(p => p.categoria === 'postres')
  const cervezas        = productos.filter(p => p.categoria === 'cervezas')
  const jugosBebidas    = productos.filter(p => p.categoria === 'jugos_bebidas')
  const tragos          = productos.filter(p => p.categoria === 'tragos')

  // ─── Mesa selection ───────────────────────────────────
  const handleSelectMesa = (mesaId: string) => {
    setSelectedMesaId(mesaId)
    const existingComanda = comandas.find(c => c.mesaId === mesaId && c.estado !== 'pagado')
    if (existingComanda) {
      setCurrentComanda(existingComanda)
    } else {
      const mesa = mesas.find(m => m.id === mesaId)
      if (mesa && usuarioActual) {
        const newComanda: Comanda = {
          id: generateId(),
          mesaId,
          mesaNombre: mesa.nombre,
          usuarioId: usuarioActual.id,
          usuarioNombre: usuarioActual.nombre,
          estado: 'pendiente',
          creadoAt: Date.now(),
          items: [],
          descuento: 0,
          tipoDescuento: null,
          propina: propinaDefault,
          tipoPropina: 'porcentaje',
        }
        dispatch({ type: 'ADD_COMANDA', payload: newComanda })
        setCurrentComanda(newComanda)
      }
    }
  }

  // ─── Burger dialog ────────────────────────────────────
  // `editItem` opcional: cuando se pasa, el diálogo se abre en modo
  // edición y precarga la selección guardada del ítem una vez que se
  // resuelven las opciones de receta.
  const handleSelectBurger = async (burger: Producto, editItem?: ItemComanda) => {
    if (!editItem && (burger.stock ?? 0) <= 0 && burger.modoStock !== 'receta') {
      showToast(`${burger.nombre} está agotado`, 'error')
      return
    }
    setSelectedBurger(burger)
    setBurgerQuesos([])
    setBurgerIngredientes([])
    setBurgerSalsas([])
    setBurgerEspeciales([])
    setBurgerExtrasReceta([])
    setBurgerNotaEspecial(editItem?.notaEspecial || '')
    setBurgerRecetaBase([])
    setBurgerRecetaExtras([])
    let quesosOpts = quesosFallback
    let ingredientesOpts = ingredientesEstandarFallback
    let salsasOpts = salsasFallback
    let extrasLines: RecetaOpcionLinea[] = []
    setBurgerOpcionesQuesos(quesosOpts)
    setBurgerOpcionesIngredientes(ingredientesOpts)
    setBurgerOpcionesSalsas(salsasOpts)
    setShowBurgerDialog(true)
    setBurgerRecetaLoading(true)
    try {
      const res = await fetch(
        `/api/recetas?producto_id=${encodeURIComponent(burger.id)}&opciones=true`,
      )
      if (res.ok) {
        const data = await res.json()
        const opcionales = Array.isArray(data.opcionales) ? data.opcionales : []
        const extras = Array.isArray(data.extras) ? data.extras : []
        const base = Array.isArray(data.base) ? data.base : []
        if (opcionales.length > 0) {
          const split = splitOpcionalesReceta(opcionales)
          quesosOpts = split.quesos.map(opcionLabel)
          ingredientesOpts = split.ingredientes.map(opcionLabel)
          salsasOpts = split.salsas.map(opcionLabel)
          setBurgerOpcionesQuesos(quesosOpts)
          setBurgerOpcionesIngredientes(ingredientesOpts)
          setBurgerOpcionesSalsas(salsasOpts)
        }
        extrasLines = extras
        setBurgerRecetaBase(base)
        setBurgerRecetaExtras(extras)
      }
    } catch {
      /* fallback lists already set */
    } finally {
      setBurgerRecetaLoading(false)
    }

    // Precarga de la selección del ítem que se está editando, ahora que
    // ya conocemos las opciones reales (receta o fallback).
    if (editItem) {
      const estandar = editItem.ingredientesEstandar || []
      setBurgerQuesos(estandar.filter((x) => quesosOpts.includes(x)))
      setBurgerIngredientes(estandar.filter((x) => ingredientesOpts.includes(x)))
      setBurgerSalsas(estandar.filter((x) => salsasOpts.includes(x)))
      const espIds = (editItem.ingredientesEspeciales || []).map((e) => e.id)
      setBurgerEspeciales(
        espIds.filter((id) => ingredientesEspeciales.some((p) => p.id === id)),
      )
      setBurgerExtrasReceta(
        espIds.filter((id) => extrasLines.some((l) => l.ingrediente_id === id)),
      )
    }
  }

  const toggleBurgerExtraReceta = (ingredienteId: string) => {
    setBurgerExtrasReceta((prev) =>
      prev.includes(ingredienteId) ? prev.filter((x) => x !== ingredienteId) : [...prev, ingredienteId],
    )
  }

  const toggleQueso = (q: string) => {
    setBurgerQuesos(prev =>
      prev.includes(q) ? prev.filter(x => x !== q) : prev.length < MAX_QUESOS ? [...prev, q] : prev
    )
  }

  const toggleIngrediente = (ing: string) => {
    setBurgerIngredientes(prev =>
      prev.includes(ing) ? prev.filter(x => x !== ing) : prev.length < MAX_INGREDIENTES ? [...prev, ing] : prev
    )
  }

  const toggleSalsa = (s: string) => {
    setBurgerSalsas(prev =>
      prev.includes(s) ? prev.filter(x => x !== s) : prev.length < MAX_SALSAS ? [...prev, s] : prev
    )
  }

  const toggleEspecial = (id: string) => {
    setBurgerEspeciales(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const toggleItemEspecial = (id: string) => {
    setItemEspeciales(prev =>
      prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]
    )
  }

  const especialesSeleccionados = (ids: string[]) =>
    ids
      .map(id => ingredientesEspeciales.find(i => i.id === id))
      .filter((esp): esp is Producto => Boolean(esp))
      .map(esp => ({
        id: esp.id,
        nombre: esp.nombre,
        costoAdicional: Number(esp.costoAdicional) || 0,
      }))

  const handleConfirmBurger = async () => {
    if (!selectedBurger || !currentComanda) return

    const especialesProducto = especialesSeleccionados(burgerEspeciales)
    const extrasReceta = burgerRecetaExtras
      .filter((line) => burgerExtrasReceta.includes(line.ingrediente_id))
      .map((line) => ({
        id: line.ingrediente_id,
        nombre: opcionLabel(line),
        costoAdicional: Number(line.costo_adicional) || 0,
      }))
    const especiales = [...especialesProducto, ...extrasReceta]
    const costoEspeciales = especiales.reduce((sum, esp) => sum + esp.costoAdicional, 0)

    const allIngredientes = [...burgerQuesos, ...burgerIngredientes, ...burgerSalsas]

    // Modo edición: actualiza el ítem existente (local o ya en cocina).
    if (editingItemId) {
      await applyItemEdit(editingItemId, {
        ingredientesEstandar: allIngredientes,
        ingredientesEspeciales: especiales,
        salsaSeleccionada: '',
        notas: '',
        notaEspecial: burgerNotaEspecial,
        precio: selectedBurger.precio + costoEspeciales,
      })
      setShowBurgerDialog(false)
      return
    }

    const newItem: ItemComanda = {
      id: generateId(),
      productoId: selectedBurger.id,
      productoNombre: selectedBurger.nombre,
      categoria: selectedBurger.categoria,
      cantidad: 1,
      ingredientesEstandar: allIngredientes,
      ingredientesEspeciales: especiales,
      salsaSeleccionada: '',
      notas: '',
      notaEspecial: burgerNotaEspecial,
      precio: selectedBurger.precio + costoEspeciales,
      estado: 'pendiente',
    }

    const updatedComanda: Comanda = { ...currentComanda, items: [...currentComanda.items, newItem] }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
    setShowBurgerDialog(false)
    showToast(`${selectedBurger.nombre} agregada`, 'success')
  }

  // ─── Generic item dialog ──────────────────────────────
  const handleSelectItem = (item: Producto) => {
    if ((item.stock ?? 0) <= 0) {
      showToast(`${item.nombre} está agotado`, 'error')
      return
    }
    if (item.categoria === 'burgers') {
      handleSelectBurger(item)
      return
    }
    setSelectedItem(item)
    setItemVariante(item.variantes?.[0]?.nombre || '')
    setItemNotas('')
    setItemNotaEspecial('')
    setItemEspeciales([])
    setItemCantidad(1)
    setShowItemDialog(true)
  }

  const handleConfirmItem = async () => {
    if (!selectedItem || !currentComanda) return
    // El control de stock solo aplica al agregar un ítem nuevo. Al editar
    // un ítem ya existente (incluso ya enviado) permitimos el cambio para
    // poder corregir contratiempos sin que un stock momentáneamente bajo
    // lo bloquee.
    if (!editingItemId && itemCantidad > (selectedItem.stock ?? 0)) {
      showToast(`Stock disponible: ${selectedItem.stock}`, 'error')
      return
    }

    const variante = selectedItem.variantes?.find(v => v.nombre === itemVariante)
    const precioBase = variante?.precio || selectedItem.precio
    const especiales = especialesSeleccionados(itemEspeciales)
    const costoEspeciales = especiales.reduce((sum, esp) => sum + esp.costoAdicional, 0)

    // Modo edición: actualiza el ítem existente (local o ya en cocina).
    if (editingItemId) {
      await applyItemEdit(editingItemId, {
        cantidad: itemCantidad,
        ingredientesEspeciales: especiales,
        notas: itemNotas,
        notaEspecial: itemNotaEspecial,
        precio: precioBase + costoEspeciales,
        variante: itemVariante || undefined,
      })
      setShowItemDialog(false)
      return
    }

    const newItem: ItemComanda = {
      id: generateId(),
      productoId: selectedItem.id,
      productoNombre: selectedItem.nombre,
      categoria: selectedItem.categoria,
      cantidad: itemCantidad,
      ingredientesEstandar: [],
      ingredientesEspeciales: especiales,
      salsaSeleccionada: '',
      notas: itemNotas,
      notaEspecial: itemNotaEspecial,
      precio: precioBase + costoEspeciales,
      variante: itemVariante || undefined,
      estado: 'pendiente',
    }

    const updatedComanda: Comanda = { ...currentComanda, items: [...currentComanda.items, newItem] }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
    setShowItemDialog(false)
    showToast(`${selectedItem.nombre} agregado`, 'success')
  }

  const handleRemoveItem = async (itemId: string) => {
    if (!currentComanda) return
    // Sesión 8 (F10): un ítem ya enviado vive en el servidor; antes el botón solo lo quitaba de
    // la pantalla y reaparecía en el siguiente sondeo. Ahora se borra de verdad (el servidor
    // devuelve el stock si la cocina aún no lo toca) y, si no se puede, se avisa y se deja.
    let ordenCerrada = false
    if (isPersistedId(itemId)) {
      try {
        // Sesión 9 (F20): si era el último ítem sin pagar de una orden con cobros parciales,
        // el servidor la cierra como pagada.
        ordenCerrada = (await eliminarItemOrden(itemId)).orden_cerrada
      } catch (error) {
        showToast(mensajeAccionable(error, 'No se pudo eliminar el ítem'), 'error')
        return
      }
    }
    const updatedComanda: Comanda = {
      ...currentComanda,
      items: currentComanda.items.filter(i => i.id !== itemId),
      ...(ordenCerrada ? { estado: 'pagado' as const } : {}),
    }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
    if (ordenCerrada) {
      showToast('Ítem eliminado: lo que quedaba ya estaba cobrado, la orden se cerró como pagada.', 'success')
    }
  }

  // ─── Edición de un ítem existente ─────────────────────
  // Arma el JSON de metadata (salsa/notas/nota especial/especiales) tal
  // como lo espera la cocina/bar al leer items_orden.notas_especiales.
  const buildItemMetadata = (item: ItemComanda) =>
    JSON.stringify({
      salsa: item.salsaSeleccionada || '',
      notas: item.notas || '',
      notaEspecial: item.notaEspecial || '',
      ingredientesEspeciales: item.ingredientesEspeciales || [],
    })

  // Aplica cambios a un ítem de la comanda. Si el ítem ya fue enviado a
  // cocina/bar (id persistido), también persiste el cambio en la base de
  // datos para que el cocinero vea la corrección. Si es local, solo
  // actualiza el estado en memoria.
  const applyItemEdit = async (itemId: string, cambios: Partial<ItemComanda>) => {
    if (!currentComanda) return
    const existente = currentComanda.items.find((i) => i.id === itemId)
    if (!existente) return
    const actualizado: ItemComanda = { ...existente, ...cambios }

    if (isPersistedId(itemId)) {
      try {
        // Sin precio: lo recalcula el servidor (producto + extras) y lo devuelve.
        const guardado = await actualizarItemOrden(itemId, {
          cantidad: actualizado.cantidad,
          modificadores: actualizado.ingredientesEstandar || [],
          notas_especiales: buildItemMetadata(actualizado),
        })
        const precioServidor = Number(guardado?.precio_unitario)
        if (Number.isFinite(precioServidor)) actualizado.precio = precioServidor
      } catch (error) {
        showToast(
          error instanceof Error ? error.message : 'No se pudo actualizar el ítem',
          'error',
        )
        return
      }
    }

    const updatedComanda: Comanda = {
      ...currentComanda,
      items: currentComanda.items.map((i) => (i.id === itemId ? actualizado : i)),
    }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
    setEditingItemId(null)
    showToast('Ítem actualizado', 'success')
  }

  // Abre el diálogo correspondiente en modo edición, precargando la
  // selección actual del ítem. No se permite editar ítems ya listos o
  // entregados (no tiene sentido cambiar algo que ya salió a la mesa).
  const handleEditItem = (item: ItemComanda) => {
    // Sesión 13 (F11): el servidor también lo exige (409 ITEM_YA_PREPARADO) desde que cocina empieza.
    if (item.estado === 'en_preparacion' || item.estado === 'listo' || item.estado === 'entregado') {
      showToast(
        item.estado === 'en_preparacion'
          ? 'Cocina ya está preparando este ítem y no puede editarse'
          : 'Este ítem ya está listo/entregado y no puede editarse',
        'error',
      )
      return
    }
    const producto = productos.find((p) => p.id === item.productoId)
    if (!producto) {
      showToast('No se encontró el producto para editar', 'error')
      return
    }
    setEditingItemId(item.id)
    if (producto.categoria === 'burgers') {
      handleSelectBurger(producto, item)
    } else {
      setSelectedItem(producto)
      setItemVariante(item.variante || producto.variantes?.[0]?.nombre || '')
      setItemNotas(item.notas || '')
      setItemNotaEspecial(item.notaEspecial || '')
      setItemEspeciales(
        (item.ingredientesEspeciales || [])
          .map((e) => e.id)
          .filter((id) => ingredientesEspeciales.some((p) => p.id === id)),
      )
      setItemCantidad(item.cantidad)
      setShowItemDialog(true)
    }
  }

  const handleUpdateItemQty = (itemId: string, delta: number) => {
    if (!currentComanda) return
    const updatedComanda: Comanda = {
      ...currentComanda,
      items: currentComanda.items.map(item =>
        item.id === itemId ? { ...item, cantidad: Math.max(1, item.cantidad + delta) } : item
      ),
    }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
  }

  // ─── Totals ───────────────────────────────────────────
  const subtotal = currentComanda?.items.reduce((sum, item) => sum + item.precio * item.cantidad, 0) || 0
  const descuentoMonto = (() => {
    if (!currentComanda || !currentComanda.tipoDescuento) return 0
    switch (currentComanda.tipoDescuento) {
      case 'porcentaje':
        return subtotal * (currentComanda.descuento / 100)
      case 'monto_fijo':
      case 'cortesia_parcial':
        return Math.min(currentComanda.descuento || 0, subtotal)
      case 'cortesia_total':
        return subtotal
      default:
        return 0
    }
  })()
  const baseImponible = Math.max(subtotal - descuentoMonto, 0)
  // Los precios de la carta ya incluyen IVA: se desglosa, no se suma (misma
  // regla que lib/cobro.ts; con `precios_incluyen_iva: false` sí se suma).
  const preciosIncluyenIva = configuracion.precios_incluyen_iva !== false
  const impuestoMonto = !impuestoHabilitado
    ? 0
    : preciosIncluyenIva
      ? Math.round(baseImponible - baseImponible / (1 + tasaImpuesto / 100))
      : Math.round(baseImponible * (tasaImpuesto / 100))
  const propinaMonto = currentComanda?.tipoPropina === 'porcentaje'
    ? baseImponible * (currentComanda.propina / 100)
    : (currentComanda?.propina || 0)
  const total = (preciosIncluyenIva ? baseImponible : baseImponible + impuestoMonto) + propinaMonto

  const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  const isPersistedId = (id: string) => UUID_RE.test(id)

  // ─── Send to kitchen ──────────────────────────────────
  // Sesión 28 (W6): devuelve la comanda ya guardada (o la actual si no había nada nuevo que enviar) y `null` si no se
  // envió; «Enviar y Cobrar» lo usa para seguir con el cobro. `diferirCopias` guarda el aviso de copias para cocina y bar
  // hasta que se cierre el diálogo de cobro (así no se apilan dos diálogos).
  const handleEnviarCocina = async (opciones?: { diferirCopias?: boolean }): Promise<Comanda | null> => {
    if (!currentComanda || currentComanda.items.length === 0) {
      showToast('Agrega items a la comanda primero', 'error')
      return null
    }
    // Cajero sin permiso vigente: cortamos antes de pegarle al server.
    // El server igualmente rechazará (cinturón + tiradores) pero acá el
    // mensaje es más claro y no tira la transacción a medias.
    if (esCajero && permisoAperturaVigente === false) {
      showToast(
        'No tienes permiso para abrir mesas. Pídele al admin un permiso temporal (o un rol adicional de mesero permanente).',
        'error',
      )
      return null
    }

    try {
      // Sesión 8 (#11): la comanda completa viaja en UNA llamada y se guarda en UNA transacción
      // del servidor (orden + ítems + stock + estado + montos). Si algo falla no queda nada a
      // medias, así que ya no hay rollback que hacer desde el navegador. El servidor decide el
      // usuario (sesión), los precios, los montos y la hora de envío.
      const esOrdenPersistida = isPersistedId(currentComanda.id)
      const itemsPendientesDeEnviar = esOrdenPersistida
        ? currentComanda.items.filter((item) => !isPersistedId(item.id))
        : currentComanda.items
      if (itemsPendientesDeEnviar.length === 0) {
        showToast('Comanda ya estaba enviada', 'success')
        return currentComanda
      }

      const { orden: ordenGuardada, items: itemsGuardados } = await enviarComandaApi({
        ...(esOrdenPersistida
          ? { orden_id: currentComanda.id }
          : { mesa_id: currentComanda.mesaId }),
        items: itemsPendientesDeEnviar.map((item) => {
          const metadata = {
            salsa: item.salsaSeleccionada || '',
            notas: item.notas || '',
            notaEspecial: item.notaEspecial || '',
            ingredientesEspeciales: item.ingredientesEspeciales || [],
          }
          return {
            producto_id: item.productoId,
            cantidad: item.cantidad,
            modificadores: item.ingredientesEstandar || [],
            extras_ingredientes: (item.ingredientesEspeciales || []).map((e) => ({
              ingrediente_id: e.id,
              cantidad: 1,
            })),
            notas_especiales: JSON.stringify(metadata),
          }
        }),
      })
      const ordenId: string = ordenGuardada?.id
      if (ordenId) {
        const idsPersistidosPorLocal = new Map<string, string>()
        const preciosServidor = new Map<string, number>()
        itemsPendientesDeEnviar.forEach((item, i) => {
          const guardado = itemsGuardados?.[i]
          if (!guardado?.id) throw new Error(`No se pudo enviar ${item.productoNombre}`)
          idsPersistidosPorLocal.set(item.id, guardado.id)
          // El precio lo calculó el servidor: la comanda adopta ese valor.
          const precioServidor = Number(guardado.precio_unitario)
          if (Number.isFinite(precioServidor)) preciosServidor.set(item.id, precioServidor)
        })

        // Sesión 15 (F23): el servidor ya dejó la mesa ocupada dentro de la misma transacción del envío; aquí solo se
        // refleja en la pantalla (sin otra llamada que pudiera fallar y dejar una comanda enviada con la mesa libre).
        const mesa = mesas.find(m => m.id === currentComanda.mesaId)
        if (mesa && mesa.estado !== 'ocupada') {
          dispatch({ type: 'UPDATE_MESA', payload: { ...mesa, estado: 'ocupada' } })
        }

        const updatedComanda: Comanda = {
          ...currentComanda,
          id: ordenId,
          estado: 'en_cocina',
          items: currentComanda.items.map((item) => ({
            ...item,
            id: idsPersistidosPorLocal.get(item.id) || item.id,
            precio: preciosServidor.get(item.id) ?? item.precio,
            estado: isPersistedId(item.id) ? item.estado : 'pendiente',
          })),
        }

        if (esOrdenPersistida) {
          dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
        } else {
          // Replace the temporary local comanda id with Neon UUID.
          dispatch({ type: 'DELETE_COMANDA', payload: currentComanda.id })
          dispatch({ type: 'ADD_COMANDA', payload: updatedComanda })
        }
        setCurrentComanda(updatedComanda)
        showToast(
          itemsPendientesDeEnviar.length > 0
            ? 'Comanda enviada/actualizada en cocina/bar'
            : 'Comanda ya estaba enviada',
          'success'
        )

        // KDS doble: preguntar al operador si desea imprimir copia física
        // para cocina y/o bar (la selección queda guardada en localStorage
        // para la próxima comanda). El operador siempre puede saltarse la
        // impresión. Se omite el prompt si el master switch en Configuración
        // está apagado o si no hay ítems nuevos que imprimir.
        if (copiasPromptHabilitado && itemsPendientesDeEnviar.length > 0) {
          const snapshot: Comanda = {
            ...updatedComanda,
            items: itemsPendientesDeEnviar,
          }
          const { cocina, bar } = splitComandaParaEstaciones(snapshot, productos, {
            nombreNegocio,
            soloPendientes: false,
          })
          if (cocina || bar) {
            if (opciones?.diferirCopias) copiasDiferidasRef.current = { cocina, bar }
            else abrirAvisoCopias(cocina, bar)
          }
        }
        return updatedComanda
      }
      return null
    } catch (error) {
      console.error('Error sending to kitchen:', error)
      showToast(mensajeAccionable(error, 'Error al enviar a cocina'), 'error')
      return null
    }
  }

  const abrirAvisoCopias = (cocina: TicketData | null, bar: TicketData | null) => {
    setKitchenIntentCocina(cocina)
    setKitchenIntentBar(bar)
    const prefCocina = leerPreferenciaImpresion(LS_COCINA_KEY)
    const prefBar = leerPreferenciaImpresion(LS_BAR_KEY)
    setIntentImprimirCocina(!!cocina && prefCocina)
    setIntentImprimirBar(!!bar && prefBar)
    setShowKitchenIntentDialog(true)
  }

  // Sesión 28 (W6): rol efectivo (principal o adicionales) que puede cobrar. El servidor lo vuelve a comprobar en `POST /api/pagos`.
  const puedeCobrar = puedeCobrarEnPantalla(usuarioActual?.rol, usuarioActual?.roles_adicionales)

  const handleCerrarEnviarCobrar = (r: ResultadoEnviarCobrar) => {
    setShowEnviarCobrar(false)
    if (r.resultado === 'pendiente') {
      showToast('La comanda quedó enviada a cocina y el cobro sigue pendiente en Pagos.', 'info')
    }
    const copias = copiasDiferidasRef.current
    copiasDiferidasRef.current = null
    if (copias) abrirAvisoCopias(copias.cocina, copias.bar)
    // Cobrada por completo: la comanda ya no es de esta mesa; se vuelve a la lista (la mesa sigue ocupada hasta liberarla).
    if (r.resultado === 'cobrado' && r.ordenCerrada) handleChangeMesa()
  }

  // ─── Delivery (entregar items listos) ─────────────────
  // Lista de items en estados 'listo' o 'entregado' a través de TODAS las
  // comandas activas (no pagadas/canceladas). El widget muestra ambos para
  // que el mesero tenga claridad de qué entregó y qué falta por entregar.
  const itemsEntregaTracking = useMemo(() => {
    type EntregaItem = {
      comandaId: string
      itemId: string
      mesaNombre: string
      productoNombre: string
      cantidad: number
      categoria: string
      variante?: string
      ingredientesEstandar: string[]
      ingredientesEspeciales: { nombre: string }[]
      notaEspecial?: string
      notas?: string
      estado: 'listo' | 'entregado'
    }
    const out: EntregaItem[] = []
    for (const c of comandas) {
      if (c.estado === 'pagado' || c.estado === 'cancelado') continue
      for (const it of c.items) {
        if (it.estado === 'listo' || it.estado === 'entregado') {
          out.push({
            comandaId: c.id,
            itemId: it.id,
            mesaNombre: c.mesaNombre,
            productoNombre: it.productoNombre,
            cantidad: it.cantidad,
            categoria: it.categoria || '',
            variante: it.variante,
            ingredientesEstandar: it.ingredientesEstandar || [],
            ingredientesEspeciales: (it.ingredientesEspeciales || []).map((e) => ({
              nombre: e.nombre,
            })),
            notaEspecial: it.notaEspecial,
            notas: it.notas,
            estado: it.estado,
          })
        }
      }
    }
    return out
  }, [comandas])

  const pendientesEntregaCount = itemsEntregaTracking.filter(
    (it) => it.estado === 'listo',
  ).length

  const handleMarcarEntregado = async (_comandaId: string, itemId: string) => {
    if (entregandoIds.has(itemId)) return
    setEntregandoIds((prev) => {
      const next = new Set(prev)
      next.add(itemId)
      return next
    })
    try {
      // El backend persiste el estado_item y sincroniza el estado de la
      // orden automáticamente (todos entregados → orden entregada).
      await actualizarItemOrden(itemId, { estado_item: 'entregado' })
      await recargarOrdenes()
      showToast('Producto entregado', 'success')
    } catch (error) {
      console.error('Error marcando entregado:', error)
      const msg = error instanceof Error ? error.message : 'No se pudo marcar como entregado'
      showToast(msg, 'error')
    } finally {
      setEntregandoIds((prev) => {
        const next = new Set(prev)
        next.delete(itemId)
        return next
      })
    }
  }

  // ─── Discount ─────────────────────────────────────────
  const permisoActual = usuarioActual ? permisosDescuento[usuarioActual.rol] : null
  const tieneDescuento =
    !!currentComanda && currentComanda.descuento > 0 && !!currentComanda.tipoDescuento
  const valorNumDescuento = Number(descuentoValor)
  const valorEsValido = Number.isFinite(valorNumDescuento) && valorNumDescuento > 0
  const esCortesia = descuentoTipo === 'cortesia_total' || descuentoTipo === 'cortesia_parcial'
  const requiereAdmin = !permisoActual?.puede ||
    (descuentoTipo === 'porcentaje' && valorEsValido && valorNumDescuento > (permisoActual?.limiteMax ?? 0)) ||
    descuentoTipo === 'cortesia_total'

  // F77: el servidor exige el uuid de una orden guardada; con la comanda sin enviar (id temporal) no se ofrece el descuento.
  const MENSAJE_DESCUENTO_SIN_ENVIAR = 'Envía la comanda para aplicar un descuento'
  const descuentoDisponible = !!currentComanda && isPersistedId(currentComanda.id)

  const handleOpenDescuento = () => {
    if (!usuarioActual) return
    if (!currentComanda || !isPersistedId(currentComanda.id)) {
      showToast(MENSAJE_DESCUENTO_SIN_ENVIAR, 'info')
      return
    }
    if (tieneDescuento && currentComanda) {
      setDescuentoTipo((currentComanda.tipoDescuento as TipoDescuento) || 'porcentaje')
      setDescuentoValor(String(currentComanda.descuento))
      setDescuentoMotivo(currentComanda.motivoDescuento || '')
    } else {
      setDescuentoTipo('porcentaje')
      setDescuentoValor('')
      setDescuentoMotivo('')
    }
    setAuthPin('')
    setShowDescuentoDialog(true)
  }

  const persistirDescuento = async (
    valor: number,
    tipo: TipoDescuento,
    motivo: string,
    autorizadoPorId?: string | null,
    autorizacion?: string | null
  ) => {
    if (!currentComanda || !usuarioActual) return
    const result = await crearDescuentoApi({
      orden_id: currentComanda.id,
      tipo,
      valor,
      motivo,
      // Token firmado de 5 min que entrega verificar-pin al admin; el
      // servidor ya no acepta el id del autorizador.
      autorizacion: autorizacion || null,
    })
    if (!result) return
    const updatedComanda: Comanda = {
      ...currentComanda,
      descuento: valor,
      tipoDescuento: tipo,
      motivoDescuento: motivo,
      descuentoAplicadoPor: usuarioActual.nombre,
      descuentoAutorizadoPor: autorizadoPorId
        ? state.usuarios.find((u) => u.id === autorizadoPorId)?.nombre
        : undefined,
    }
    dispatch({ type: 'UPDATE_COMANDA', payload: updatedComanda })
    setCurrentComanda(updatedComanda)
    setShowDescuentoDialog(false)
    setAuthPin('')
    showToast('Descuento aplicado', 'success')
  }

  const handleApplyDescuento = async () => {
    if (!currentComanda || !usuarioActual || !permisoActual) return
    if (!valorEsValido) {
      showToast('Ingresa un valor válido', 'error')
      return
    }
    if (descuentoTipo === 'porcentaje' && valorNumDescuento > 100) {
      showToast('El porcentaje no puede superar 100%', 'error')
      return
    }
    if (permisoActual.requiereMotivo && !descuentoMotivo.trim()) {
      showToast('El motivo es requerido', 'error')
      return
    }

    if (!requiereAdmin) {
      await persistirDescuento(valorNumDescuento, descuentoTipo, descuentoMotivo.trim() || '—')
      return
    }

    if (!authPin) {
      showToast('Ingresa el PIN del administrador', 'error')
      return
    }
    const admin = state.usuarios.find((u) => u.rol === 'admin' || u.rol === 'administrador')
    if (!admin?.email) {
      showToast('No hay administrador configurado', 'error')
      return
    }
    try {
      const res = await fetch('/api/auth/verificar-pin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: admin.email, pin: authPin }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.valido || !data?.autorizacion) {
        if (res.status === 429 && data?.error) {
          showToast(String(data.error), 'error')
          return
        }
        showToast('PIN incorrecto', 'error')
        return
      }
      await persistirDescuento(
        valorNumDescuento,
        descuentoTipo,
        descuentoMotivo.trim() || 'Autorizado por administrador',
        data.usuario.id,
        data.autorizacion
      )
    } catch {
      showToast('Error de conexión', 'error')
    }
  }

  const [showPrintDialog, setShowPrintDialog] = useState(false)
  const [showPrecuentaDialog, setShowPrecuentaDialog] = useState(false)
  const [showPrecuentaPrintDialog, setShowPrecuentaPrintDialog] = useState(false)
  const [precuentaIncluirPropina, setPrecuentaIncluirPropina] = useState(true)
  const [showKitchenPrintDialog, setShowKitchenPrintDialog] = useState(false)
  const [kitchenPrintTickets, setKitchenPrintTickets] = useState<TicketData[]>([])
  // KDS doble: diálogo de confirmación con checkboxes (cocina/bar) antes de
  // disparar la impresión. La selección se persiste por dispositivo en
  // localStorage, así que la próxima comanda viene con la misma preselección
  // pero el operador siempre puede ajustarla o saltarse la impresión.
  const [showKitchenIntentDialog, setShowKitchenIntentDialog] = useState(false)
  const [kitchenIntentCocina, setKitchenIntentCocina] = useState<TicketData | null>(null)
  const [kitchenIntentBar, setKitchenIntentBar] = useState<TicketData | null>(null)
  const [intentImprimirCocina, setIntentImprimirCocina] = useState(false)
  const [intentImprimirBar, setIntentImprimirBar] = useState(false)
  const printConfig = readPrintConfigFromState(configuracion)
  const copiasPromptHabilitado = configuracion.impresora_copias_auto !== false

  const LS_COCINA_KEY = 'sodamaster.kds.print_cocina'
  const LS_BAR_KEY = 'sodamaster.kds.print_bar'

  const leerPreferenciaImpresion = (key: string) => {
    if (typeof window === 'undefined') return false
    try {
      return window.localStorage.getItem(key) === '1'
    } catch {
      return false
    }
  }

  const guardarPreferenciaImpresion = (key: string, value: boolean) => {
    if (typeof window === 'undefined') return
    try {
      window.localStorage.setItem(key, value ? '1' : '0')
    } catch {
      /* ignorar quotaExceeded / private mode */
    }
  }

  const descuentoLabel = currentComanda
    ? currentComanda.tipoDescuento === 'porcentaje'
      ? `Descuento (${currentComanda.descuento}%)`
      : currentComanda.tipoDescuento === 'cortesia_total'
        ? 'Cortesía total'
        : currentComanda.tipoDescuento === 'cortesia_parcial'
          ? 'Cortesía parcial'
          : 'Descuento'
    : 'Descuento'

  const nombreNegocio =
    configuracion.nombre_negocio || configuracion.nombreRestaurante || 'Soda Master'

  // "Total" fiscal (consumo + IVA, sin propina). El "total" del POS general
  // sigue siendo grand-total con propina porque ya se usa en otras partes
  // (pago, persistencia de orden). En el ticket distinguimos los dos.
  const totalFiscal = preciosIncluyenIva ? baseImponible : baseImponible + impuestoMonto

  const ticketDataActual = useMemo<TicketData | null>(() => {
    if (!currentComanda) return null
    return {
      tipo: 'comanda',
      nombre_negocio: nombreNegocio,
      mesa: currentComanda.mesaNombre,
      atendido_por: currentComanda.usuarioNombre,
      fecha: currentComanda.creadoAt,
      items: comandaToTicketItems(currentComanda),
      totales: {
        subtotal,
        descuento: descuentoMonto,
        descuento_label: descuentoLabel,
        impuesto: impuestoMonto,
        impuesto_label: impuestoHabilitado
          ? `IVA ${preciosIncluyenIva ? 'incluido ' : ''}(${tasaImpuesto}%)`
          : null,
        impuesto_incluido: preciosIncluyenIva,
        propina: propinaMonto,
        total: totalFiscal,
        total_a_pagar: totalFiscal + propinaMonto,
      },
    }
  }, [currentComanda, nombreNegocio, subtotal, descuentoMonto, descuentoLabel, impuestoMonto, propinaMonto, totalFiscal, impuestoHabilitado, tasaImpuesto])

  // ─── Precuenta ─────────────────────────────────────────
  const precuentaPropina = precuentaIncluirPropina ? propinaMonto : 0

  const ticketDataPrecuenta = useMemo<TicketData | null>(() => {
    if (!currentComanda) return null
    return {
      tipo: 'precuenta',
      nombre_negocio: nombreNegocio,
      mesa: currentComanda.mesaNombre,
      atendido_por: currentComanda.usuarioNombre,
      fecha: Date.now(),
      mostrar_estado_items: true,
      items: comandaToTicketItems(currentComanda),
      totales: {
        subtotal,
        descuento: descuentoMonto,
        descuento_label: descuentoLabel,
        impuesto: impuestoMonto,
        impuesto_label: impuestoHabilitado
          ? `IVA ${preciosIncluyenIva ? 'incluido ' : ''}(${tasaImpuesto}%)`
          : null,
        impuesto_incluido: preciosIncluyenIva,
        propina: precuentaIncluirPropina ? propinaMonto : null,
        total: totalFiscal,
        total_a_pagar: totalFiscal + precuentaPropina,
      },
    }
  }, [currentComanda, nombreNegocio, subtotal, descuentoMonto, descuentoLabel, impuestoMonto, propinaMonto, precuentaIncluirPropina, precuentaPropina, totalFiscal, impuestoHabilitado, tasaImpuesto])

  const itemsEnPreparacion = currentComanda
    ? currentComanda.items.filter((it) => it.estado && it.estado !== 'listo').length
    : 0

  const handlePrintTicket = () => {
    if (!currentComanda || currentComanda.items.length === 0) return
    setShowPrintDialog(true)
  }
  const handleOpenPrecuenta = () => {
    if (!currentComanda || currentComanda.items.length === 0) return
    setPrecuentaIncluirPropina(propinasHabilitadas && propinaMonto > 0)
    setShowPrecuentaDialog(true)
  }
  const handleEmitirPrecuenta = () => {
    setShowPrecuentaDialog(false)
    setShowPrecuentaPrintDialog(true)
  }

  const handleConfirmKitchenPrint = () => {
    guardarPreferenciaImpresion(LS_COCINA_KEY, intentImprimirCocina)
    guardarPreferenciaImpresion(LS_BAR_KEY, intentImprimirBar)
    const seleccionados: TicketData[] = []
    if (intentImprimirCocina && kitchenIntentCocina) seleccionados.push(kitchenIntentCocina)
    if (intentImprimirBar && kitchenIntentBar) seleccionados.push(kitchenIntentBar)
    setShowKitchenIntentDialog(false)
    if (seleccionados.length === 0) {
      setKitchenIntentCocina(null)
      setKitchenIntentBar(null)
      return
    }
    setKitchenPrintTickets(seleccionados)
    setShowKitchenPrintDialog(true)
  }

  const handleSkipKitchenPrint = () => {
    guardarPreferenciaImpresion(LS_COCINA_KEY, intentImprimirCocina)
    guardarPreferenciaImpresion(LS_BAR_KEY, intentImprimirBar)
    setShowKitchenIntentDialog(false)
    setKitchenIntentCocina(null)
    setKitchenIntentBar(null)
  }
  const handleGoToPago = () => { if (!currentComanda) return; navigateTo('pagos') }
  const handleChangeMesa = () => { setSelectedMesaId(null); setCurrentComanda(null); clearPOSNavigation() }

  // ─── Mesa selector ────────────────────────────────────
  if (!selectedMesaId) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h1 className="text-2xl font-bold text-foreground">Selecciona una Mesa</h1>
          <EntregasButton
            count={pendientesEntregaCount}
            onClick={() => setShowEntregasDialog(true)}
          />
        </div>
        {/* Aviso para cajeros sin permiso vigente para abrir mesa.
            Pueden ver el POS (para cobrar) pero no podrán enviar
            comandas a cocina hasta que el admin les otorgue acceso. */}
        {esCajero && permisoAperturaVigente === false && (
          <div className="rounded-lg border border-amber-500/50 bg-amber-500/10 p-3 text-sm">
            <p className="font-semibold text-amber-500">
              No tenés permiso para abrir mesas
            </p>
            <p className="text-muted-foreground">
              Como cajero podés cobrar, pero para abrir una comanda nueva
              necesitás que un administrador te otorgue el permiso
              <span className="font-medium"> "Apertura de mesa"</span> con
              vigencia. Mientras tanto, podés seleccionar una mesa sólo
              para agregar/cobrar comandas ya abiertas por otro empleado.
            </p>
          </div>
        )}
        {esCajero && permisoAperturaVigente === true && permisoAperturaInfo?.valido_hasta && (
          <div className="rounded-lg border border-emerald-500/40 bg-emerald-500/5 p-3 text-xs text-emerald-400">
            Permiso de apertura de mesa vigente hasta{' '}
            {new Date(permisoAperturaInfo.valido_hasta).toLocaleString()}
          </div>
        )}
        <div className="grid gap-4 grid-cols-2 sm:grid-cols-3 lg:grid-cols-4">
          {mesas.map((mesa) => (
            <button
              key={mesa.id}
              type="button"
              className={cn(
                'bg-card text-card-foreground flex flex-col items-center justify-center gap-1 rounded-xl border-2 p-6 shadow-sm transition-all hover:scale-[1.02] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500',
                mesa.estado === 'libre'     && 'border-green-500/50 bg-green-500/5 hover:border-green-500',
                mesa.estado === 'ocupada'   && 'border-red-500/50   bg-red-500/5   hover:border-red-500',
                mesa.estado === 'reservada' && 'border-yellow-500/50 bg-yellow-500/5 hover:border-yellow-500'
              )}
              onClick={() => handleSelectMesa(mesa.id)}
            >
              <span className="text-xl font-bold text-foreground">{mesa.nombre || `Mesa ${mesa.numero}`}</span>
              <span className="text-xs text-muted-foreground">Cap. {mesa.capacidad}</span>
              <Badge
                className={cn(
                  'mt-1 capitalize',
                  mesa.estado === 'libre'     && 'bg-green-500 text-zinc-950',
                  mesa.estado === 'ocupada'   && 'bg-red-700 text-white',
                  mesa.estado === 'reservada' && 'bg-yellow-500 text-zinc-900'
                )}
              >
                {mesa.estado}
              </Badge>
            </button>
          ))}
        </div>

        <EntregasDialog
          open={showEntregasDialog}
          onOpenChange={setShowEntregasDialog}
          items={itemsEntregaTracking}
          entregandoIds={entregandoIds}
          onMarcarEntregado={handleMarcarEntregado}
        />
      </div>
    )
  }

  // ─── Main POS ─────────────────────────────────────────
  const cantidadItems =
    currentComanda?.items.reduce((sum, it) => sum + it.cantidad, 0) || 0

  return (
    <>
      <div className="flex h-[calc(100vh-3.5rem-5rem)] flex-col md:h-[calc(100vh-3.5rem-1.5rem)] md:flex-row gap-4">

        {/* ── Products ── */}
        <div className="flex-1 overflow-auto md:border-r md:border-border p-4">
          <div className="mb-4 flex items-center justify-between gap-2">
            <div className="flex items-center gap-3 flex-wrap">
              <h1 className="text-xl font-bold text-foreground">{selectedMesa?.nombre}</h1>
              {currentComanda && (
                <Badge className={cn(getEstadoComandaColor(currentComanda.estado))}>
                  {getEstadoComandaLabel(currentComanda.estado)}
                </Badge>
              )}
            </div>
            <div className="flex items-center gap-2">
              <EntregasButton
                count={pendientesEntregaCount}
                onClick={() => setShowEntregasDialog(true)}
              />
              <Button variant="outline" size="sm" onClick={handleChangeMesa}>
                <ArrowLeft className="mr-2 h-4 w-4" />
                Cambiar Mesa
              </Button>
            </div>
          </div>

          {/* Mobile tabs */}
          <div className="lg:hidden">
            <Tabs value={activeTab} onValueChange={setActiveTab}>
              <TabsList className="grid w-full grid-cols-2 bg-muted">
                <TabsTrigger value="comidas" className="data-[state=active]:bg-amber-500 data-[state=active]:text-zinc-900">
                  <ChefHat className="mr-2 h-4 w-4" /> Comidas
                </TabsTrigger>
                <TabsTrigger value="bebidas" className="data-[state=active]:bg-amber-500 data-[state=active]:text-zinc-900">
                  <Wine className="mr-2 h-4 w-4" /> Bebidas
                </TabsTrigger>
              </TabsList>
              <TabsContent value="comidas" className="mt-4 space-y-4">
                <ProductSection title="Burgers" items={burgers} onSelect={handleSelectItem} />
                <ProductSection title="Entradas" items={entradas} onSelect={handleSelectItem} />
                <ProductSection title="Acompañamientos" items={acompañamientos} onSelect={handleSelectItem} />
                <ProductSection title="Postres" items={postres} onSelect={handleSelectItem} />
              </TabsContent>
              <TabsContent value="bebidas" className="mt-4 space-y-4">
                <ProductSection title="Cervezas" icon="beer" items={cervezas} onSelect={handleSelectItem} />
                <ProductSection title="Jugos y Bebidas" icon="water" items={jugosBebidas} onSelect={handleSelectItem} />
                <ProductSection title="Tragos" icon="martini" items={tragos} onSelect={handleSelectItem} />
              </TabsContent>
            </Tabs>
          </div>

          {/* Desktop 2-column layout */}
          <div className="hidden lg:grid lg:grid-cols-2 lg:gap-6">
            <div className="space-y-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-amber-500">
                <ChefHat className="h-5 w-5" /> Comidas
              </h3>
              <ProductSection title="Burgers" items={burgers} onSelect={handleSelectItem} />
              <ProductSection title="Entradas" items={entradas} onSelect={handleSelectItem} />
              <ProductSection title="Acompañamientos" items={acompañamientos} onSelect={handleSelectItem} />
              <ProductSection title="Postres" items={postres} onSelect={handleSelectItem} />
            </div>
            <div className="space-y-4">
              <h3 className="flex items-center gap-2 text-lg font-semibold text-amber-500">
                <Wine className="h-5 w-5" /> Bebidas
              </h3>
              <ProductSection title="Cervezas" icon="beer" items={cervezas} onSelect={handleSelectItem} />
              <ProductSection title="Jugos y Bebidas" icon="water" items={jugosBebidas} onSelect={handleSelectItem} />
              <ProductSection title="Tragos" icon="martini" items={tragos} onSelect={handleSelectItem} />
            </div>
          </div>
        </div>

        {/* ── Order summary (side panel for md+) ── */}
        <aside className="hidden flex-col bg-muted/30 md:flex md:w-80 lg:w-96">
          <div className="border-b border-border p-4">
            <div className="flex items-center justify-between gap-2">
              <h3 className="font-semibold text-foreground">Resumen de Comanda</h3>
              {currentComanda && !isPersistedId(currentComanda.id) && currentComanda.items.length > 0 && (
                <Badge variant="outline" className="border-amber-500/60 text-amber-600 text-[10px]">
                  No enviada
                </Badge>
              )}
            </div>
            {currentComanda && (
              <p className="mt-1 text-xs text-muted-foreground">
                {currentComanda.mesaNombre}
                {isPersistedId(currentComanda.id)
                  ? ' • en cocina/bar — los nuevos ítems se enviarán como actualización'
                  : ' • aún no enviada a cocina/bar'}
              </p>
            )}
          </div>

          <div className="flex-1 overflow-auto p-4">
            {!currentComanda || currentComanda.items.length === 0 ? (
              <p className="text-center text-sm text-muted-foreground">No hay items en la comanda</p>
            ) : (
              <ul className="space-y-3">
                {currentComanda.items.map((item) => (
                  <li key={item.id} className="rounded-lg border border-border bg-card p-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex-1 min-w-0">
                        <p className="font-medium text-foreground truncate">
                          {item.productoNombre}
                          {item.variante && <span className="text-xs text-muted-foreground"> ({item.variante})</span>}
                        </p>
                        {item.ingredientesEstandar.length > 0 && (
                          <p className="text-xs text-muted-foreground mt-0.5">
                            + {item.ingredientesEstandar.join(', ')}
                          </p>
                        )}
                        {item.ingredientesEspeciales.length > 0 && (
                          <p className="text-xs text-amber-500 mt-0.5">
                            ⭐ {item.ingredientesEspeciales
                              .map(esp =>
                                esp.costoAdicional > 0
                                  ? `${esp.nombre} (+${formatCurrency(esp.costoAdicional)})`
                                  : esp.nombre
                              )
                              .join(', ')}
                          </p>
                        )}
                        {item.salsaSeleccionada && (
                          <p className="text-xs text-muted-foreground mt-0.5">
                            Salsas: {item.salsaSeleccionada}
                          </p>
                        )}
                        {item.notas && (
                          <p className="text-xs italic text-muted-foreground mt-0.5">
                            Nota: {item.notas}
                          </p>
                        )}
                        {item.notaEspecial && (
                          <p className="text-xs italic text-amber-500 mt-0.5">
                            📝 {item.notaEspecial}
                          </p>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {item.estado !== 'listo' && item.estado !== 'entregado' && (
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-6 w-6 text-muted-foreground hover:text-foreground"
                            onClick={() => handleEditItem(item)}
                            title="Editar ítem" aria-label={`Editar ${item.productoNombre}`}
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </Button>
                        )}
                        <Button aria-label={`Quitar ${item.productoNombre}`}
                          variant="ghost"
                          size="icon"
                          className="h-6 w-6 text-red-500 hover:text-red-600"
                          onClick={() => handleRemoveItem(item.id)}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <Button aria-label={`Quitar una unidad de ${item.productoNombre}`} variant="outline" size="icon" className="h-7 w-7"
                          onClick={() => handleUpdateItemQty(item.id, -1)}>
                          <Minus className="h-3 w-3" />
                        </Button>
                        <span className="w-6 text-center text-sm font-medium text-foreground">{item.cantidad}</span>
                        <Button aria-label={`Agregar una unidad de ${item.productoNombre}`} variant="outline" size="icon" className="h-7 w-7"
                          onClick={() => handleUpdateItemQty(item.id, 1)}>
                          <Plus className="h-3 w-3" />
                        </Button>
                      </div>
                      <span className="font-semibold text-foreground">
                        {formatCurrency(item.precio * item.cantidad)}
                      </span>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Totals & actions */}
          <div className="border-t border-border p-4">
            <div className="space-y-1.5 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span><span>{formatCurrency(subtotal)}</span>
              </div>
              {(currentComanda?.descuento ?? 0) > 0 && (
                <div className="flex justify-between text-green-500">
                  <span>
                    Descuento{' '}
                    {currentComanda!.tipoDescuento === 'porcentaje'
                      ? `(${currentComanda!.descuento}%)`
                      : currentComanda!.tipoDescuento === 'cortesia_total'
                        ? '(cortesía total)'
                        : currentComanda!.tipoDescuento === 'cortesia_parcial'
                          ? '(cortesía parcial)'
                          : '(fijo)'}
                  </span>
                  <span>-{formatCurrency(descuentoMonto)}</span>
                </div>
              )}
              {impuestoMonto > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Impuesto {preciosIncluyenIva ? 'incluido ' : ''}({tasaImpuesto}%)</span><span>{preciosIncluyenIva ? '' : '+'}{formatCurrency(impuestoMonto)}</span>
                </div>
              )}
              {(currentComanda?.propina ?? 0) > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Propina</span><span>+{formatCurrency(propinaMonto)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-base font-bold text-foreground">
                <span>Total</span><span>{formatCurrency(total)}</span>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-2 gap-2">
              <Button variant="outline" className="border-border"
                onClick={handleOpenDescuento}
                title={descuentoDisponible ? undefined : MENSAJE_DESCUENTO_SIN_ENVIAR}
                disabled={!currentComanda || currentComanda.items.length === 0 || !descuentoDisponible}>
                <Percent className="mr-2 h-4 w-4" />
                {tieneDescuento ? 'Editar descuento' : 'Aplicar descuento'}
              </Button>
              {!descuentoDisponible && currentComanda && currentComanda.items.length > 0 && (
                <p className="col-span-2 text-xs text-muted-foreground" role="note">{MENSAJE_DESCUENTO_SIN_ENVIAR}</p>
              )}
              <Button variant="outline" className="border-border"
                onClick={handlePrintTicket}
                disabled={!currentComanda || currentComanda.items.length === 0}>
                <Printer className="mr-2 h-4 w-4" /> Imprimir
              </Button>
            </div>
            <div className="mt-2">
              <Button
                variant="outline"
                className="w-full border-border"
                onClick={handleOpenPrecuenta}
                disabled={!currentComanda || currentComanda.items.length === 0}
              >
                <Receipt className="mr-2 h-4 w-4" /> Precuenta para cliente
              </Button>
            </div>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <Button
                className="bg-amber-500 text-zinc-900 hover:bg-amber-400 font-semibold"
                onClick={() => handleEnviarCocina()}
                disabled={
                  !currentComanda ||
                  currentComanda.items.length === 0 ||
                  !currentComanda.items.some((it) => !isPersistedId(it.id))
                }
              >
                <Send className="mr-2 h-4 w-4" />
                {currentComanda && isPersistedId(currentComanda.id) ? 'Enviar nuevos' : 'Enviar'}
              </Button>
              <Button
                className="bg-green-700 text-white hover:bg-green-800 font-semibold"
                onClick={handleGoToPago}
                disabled={!currentComanda || currentComanda.items.length === 0}
              >
                Ir a Pago
              </Button>
            </div>
            {puedeCobrar && (
              <div className="mt-2">
                <Button
                  variant="outline"
                  className="w-full border-amber-500/60 font-semibold text-amber-400 hover:bg-amber-500/10"
                  onClick={() => setShowEnviarCobrar(true)}
                  disabled={!currentComanda || currentComanda.items.length === 0}
                >
                  <Wallet className="mr-2 h-4 w-4" /> Enviar y Cobrar
                </Button>
              </div>
            )}
          </div>
        </aside>
      </div>

      {/* ── Mobile "Ver comanda" FAB ── */}
      {/* Sesión 21a: el botón sigue montado con el cajón abierto (lo tapa el fondo del Sheet) para que el foco vuelva a él al cerrar. */}
      {cantidadItems > 0 && (
        <button
          type="button"
          aria-haspopup="dialog"
          onClick={() => setShowComandaDrawer(true)}
          className="fixed bottom-20 right-4 z-30 flex items-center gap-2 rounded-full bg-amber-500 px-5 py-3 text-sm font-bold text-zinc-900 shadow-xl shadow-amber-500/30 hover:bg-amber-400 md:hidden"
          style={{ bottom: 'calc(env(safe-area-inset-bottom) + 5rem)' }}
        >
          <ShoppingCart className="h-4 w-4" />
          Ver comanda ({cantidadItems})
          {total > 0 && (
            <span className="ml-1 rounded-full bg-zinc-900/15 px-2 py-0.5 text-xs">
              {formatCurrency(total)}
            </span>
          )}
        </button>
      )}

      {/* ── Mobile order drawer ── */}
      {/* Sesión 21a (K2, #2): Sheet de Radix (antes un fondo con onClick hecho a mano, sin foco ni Esc). */}
      <Sheet open={showComandaDrawer} onOpenChange={setShowComandaDrawer}>
        <SheetContent
          side="bottom"
          aria-describedby={undefined}
          className="h-[85vh] max-h-[85vh] gap-0 rounded-t-2xl bg-card p-0 md:hidden"
        >
            <div className="border-b border-border p-4 pr-12">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2">
                  <SheetTitle className="font-semibold text-foreground">Resumen de Comanda</SheetTitle>
                  {currentComanda && !isPersistedId(currentComanda.id) && currentComanda.items.length > 0 && (
                    <Badge variant="outline" className="border-amber-500/60 text-amber-600 text-[10px]">
                      No enviada
                    </Badge>
                  )}
                </div>
              </div>
              {currentComanda && (
                <p className="mt-1 text-xs text-muted-foreground">
                  {currentComanda.mesaNombre}
                  {isPersistedId(currentComanda.id)
                    ? ' • en cocina/bar — los nuevos ítems se enviarán como actualización'
                    : ' • aún no enviada a cocina/bar'}
                </p>
              )}
            </div>
            <div className="flex-1 overflow-auto bg-muted/30 p-4">
              {!currentComanda || currentComanda.items.length === 0 ? (
                <p className="text-center text-sm text-muted-foreground">
                  No hay items en la comanda
                </p>
              ) : (
                <ul className="space-y-3">
                  {currentComanda.items.map((item) => (
                    <li
                      key={item.id}
                      className="rounded-lg border border-border bg-card p-3"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">
                            {item.productoNombre}
                            {item.variante && (
                              <span className="text-xs text-muted-foreground">
                                {' '}({item.variante})
                              </span>
                            )}
                          </p>
                          {item.ingredientesEstandar.length > 0 && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              + {item.ingredientesEstandar.join(', ')}
                            </p>
                          )}
                          {item.ingredientesEspeciales.length > 0 && (
                            <p className="mt-0.5 text-xs text-amber-500">
                              ⭐{' '}
                              {item.ingredientesEspeciales
                                .map((esp) =>
                                  esp.costoAdicional > 0
                                    ? `${esp.nombre} (+${formatCurrency(esp.costoAdicional)})`
                                    : esp.nombre
                                )
                                .join(', ')}
                            </p>
                          )}
                          {item.salsaSeleccionada && (
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Salsas: {item.salsaSeleccionada}
                            </p>
                          )}
                          {item.notas && (
                            <p className="mt-0.5 text-xs italic text-muted-foreground">
                              Nota: {item.notas}
                            </p>
                          )}
                          {item.notaEspecial && (
                            <p className="mt-0.5 text-xs italic text-amber-500">
                              📝 {item.notaEspecial}
                            </p>
                          )}
                        </div>
                        <div className="flex shrink-0 items-center gap-1">
                          {item.estado !== 'listo' && item.estado !== 'entregado' && (
                            <Button
                              variant="ghost"
                              size="icon"
                              className="h-8 w-8 text-muted-foreground hover:text-foreground"
                              onClick={() => handleEditItem(item)}
                              title="Editar ítem" aria-label={`Editar ${item.productoNombre}`}
                            >
                              <Pencil className="h-4 w-4" />
                            </Button>
                          )}
                          <Button aria-label={`Quitar ${item.productoNombre}`}
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-red-500 hover:text-red-600"
                            onClick={() => handleRemoveItem(item.id)}
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                      <div className="mt-2 flex items-center justify-between">
                        <div className="flex items-center gap-2">
                          <Button aria-label={`Quitar una unidad de ${item.productoNombre}`}
                            variant="outline"
                            size="icon"
                            className="h-9 w-9"
                            onClick={() => handleUpdateItemQty(item.id, -1)}
                          >
                            <Minus className="h-4 w-4" />
                          </Button>
                          <span className="w-6 text-center text-base font-medium text-foreground">
                            {item.cantidad}
                          </span>
                          <Button aria-label={`Agregar una unidad de ${item.productoNombre}`}
                            variant="outline"
                            size="icon"
                            className="h-9 w-9"
                            onClick={() => handleUpdateItemQty(item.id, 1)}
                          >
                            <Plus className="h-4 w-4" />
                          </Button>
                        </div>
                        <span className="font-semibold text-foreground">
                          {formatCurrency(item.precio * item.cantidad)}
                        </span>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div
              className="border-t border-border bg-card p-4"
              style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 1rem)' }}
            >
              <div className="space-y-1.5 text-sm">
                <div className="flex justify-between text-muted-foreground">
                  <span>Subtotal</span>
                  <span>{formatCurrency(subtotal)}</span>
                </div>
                {(currentComanda?.descuento ?? 0) > 0 && (
                  <div className="flex justify-between text-green-500">
                    <span>
                      Descuento{' '}
                      {currentComanda!.tipoDescuento === 'porcentaje'
                        ? `(${currentComanda!.descuento}%)`
                        : currentComanda!.tipoDescuento === 'cortesia_total'
                          ? '(cortesía total)'
                          : currentComanda!.tipoDescuento === 'cortesia_parcial'
                            ? '(cortesía parcial)'
                            : '(fijo)'}
                    </span>
                    <span>-{formatCurrency(descuentoMonto)}</span>
                  </div>
                )}
                {impuestoMonto > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Impuesto {preciosIncluyenIva ? 'incluido ' : ''}({tasaImpuesto}%)</span>
                    <span>{preciosIncluyenIva ? '' : '+'}{formatCurrency(impuestoMonto)}</span>
                  </div>
                )}
                {(currentComanda?.propina ?? 0) > 0 && (
                  <div className="flex justify-between text-muted-foreground">
                    <span>Propina</span>
                    <span>+{formatCurrency(propinaMonto)}</span>
                  </div>
                )}
                <div className="flex justify-between border-t border-border pt-2 text-lg font-bold text-foreground">
                  <span>Total</span>
                  <span>{formatCurrency(total)}</span>
                </div>
              </div>

              <div className="mt-4 grid grid-cols-2 gap-2">
                <Button
                  variant="outline"
                  className="min-h-[48px] border-border"
                  onClick={handleOpenDescuento}
                  title={descuentoDisponible ? undefined : MENSAJE_DESCUENTO_SIN_ENVIAR}
                  disabled={!currentComanda || currentComanda.items.length === 0 || !descuentoDisponible}
                >
                  <Percent className="mr-2 h-4 w-4" />
                  {tieneDescuento ? 'Editar' : 'Descuento'}
                </Button>
                {!descuentoDisponible && currentComanda && currentComanda.items.length > 0 && (
                  <p className="col-span-2 text-xs text-muted-foreground" role="note">{MENSAJE_DESCUENTO_SIN_ENVIAR}</p>
                )}
                <Button
                  variant="outline"
                  className="min-h-[48px] border-border"
                  onClick={handlePrintTicket}
                  disabled={!currentComanda || currentComanda.items.length === 0}
                >
                  <Printer className="mr-2 h-4 w-4" /> Imprimir
                </Button>
              </div>
              <div className="mt-2">
                <Button
                  variant="outline"
                  className="min-h-[48px] w-full border-border"
                  onClick={handleOpenPrecuenta}
                  disabled={!currentComanda || currentComanda.items.length === 0}
                >
                  <Receipt className="mr-2 h-4 w-4" /> Precuenta para cliente
                </Button>
              </div>
              <div className="mt-2 grid grid-cols-2 gap-2">
                <Button
                  className="min-h-[56px] bg-amber-500 font-semibold text-zinc-900 hover:bg-amber-400"
                  onClick={() => {
                    handleEnviarCocina()
                    setShowComandaDrawer(false)
                  }}
                  disabled={
                    !currentComanda ||
                    currentComanda.items.length === 0 ||
                    !currentComanda.items.some((it) => !isPersistedId(it.id))
                  }
                >
                  <Send className="mr-2 h-4 w-4" />
                  {currentComanda && isPersistedId(currentComanda.id) ? 'Enviar nuevos' : 'Enviar'}
                </Button>
                <Button
                  className="min-h-[56px] bg-green-700 font-semibold text-white hover:bg-green-800"
                  onClick={() => {
                    handleGoToPago()
                    setShowComandaDrawer(false)
                  }}
                  disabled={!currentComanda || currentComanda.items.length === 0}
                >
                  Ir a Pago
                </Button>
              </div>
              {puedeCobrar && (
                <div className="mt-2">
                  <Button
                    variant="outline"
                    className="min-h-[48px] w-full border-amber-500/60 font-semibold text-amber-400 hover:bg-amber-500/10"
                    onClick={() => {
                      setShowComandaDrawer(false)
                      setShowEnviarCobrar(true)
                    }}
                    disabled={!currentComanda || currentComanda.items.length === 0}
                  >
                    <Wallet className="mr-2 h-4 w-4" /> Enviar y Cobrar
                  </Button>
                </div>
              )}
            </div>
        </SheetContent>
      </Sheet>

      {/* ── Burger dialog ── */}
      <Dialog
        open={showBurgerDialog}
        onOpenChange={(v) => {
          setShowBurgerDialog(v)
          if (!v) setEditingItemId(null)
        }}
      >
        <DialogContent aria-describedby={undefined} className="max-h-[90vh] overflow-auto border-border bg-card sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              {editingItemId ? 'Editar' : 'Personalizar'} {selectedBurger?.nombre}
            </DialogTitle>
          </DialogHeader>

          <div className="space-y-5 py-4">
            {/* Price tag */}
            <div className="rounded-lg bg-muted p-3 text-sm">
              <div className="flex justify-between">
                <span className="text-muted-foreground">Precio base:</span>
                <span className="font-semibold text-foreground">{formatCurrency(selectedBurger?.precio || 0)}</span>
              </div>
            </div>

            {burgerRecetaBase.length > 0 && (
              <div className="rounded-lg border border-border bg-muted/30 p-3">
                <p className="mb-1 text-xs font-semibold uppercase text-muted-foreground">
                  Incluye (receta)
                </p>
                <p className="text-sm text-foreground">
                  {burgerRecetaBase.map((b) => opcionLabel(b)).join(', ')}
                </p>
              </div>
            )}

            {burgerRecetaLoading && (
              <p className="text-center text-sm text-muted-foreground">Cargando opciones de receta...</p>
            )}

            {/* QUESOS */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold uppercase tracking-wide text-foreground">
                  Quesos
                </h4>
                <span className="text-xs text-muted-foreground">{burgerQuesos.length}/{MAX_QUESOS} elegido</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {burgerOpcionesQuesos.map(q => (
                  <ToggleChip
                    key={q}
                    label={q}
                    selected={burgerQuesos.includes(q)}
                    disabled={burgerQuesos.length >= MAX_QUESOS && !burgerQuesos.includes(q)}
                    onToggle={() => toggleQueso(q)}
                  />
                ))}
              </div>
            </div>

            {/* INGREDIENTES */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold uppercase tracking-wide text-foreground">
                  Ingredientes
                </h4>
                <span className="text-xs text-muted-foreground">{burgerIngredientes.length}/{MAX_INGREDIENTES} elegidos</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {burgerOpcionesIngredientes.map(ing => (
                  <ToggleChip
                    key={ing}
                    label={ing}
                    selected={burgerIngredientes.includes(ing)}
                    disabled={burgerIngredientes.length >= MAX_INGREDIENTES && !burgerIngredientes.includes(ing)}
                    onToggle={() => toggleIngrediente(ing)}
                  />
                ))}
              </div>
            </div>

            {/* SALSAS */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h4 className="text-sm font-semibold uppercase tracking-wide text-foreground">
                  Salsas
                </h4>
                <span className="text-xs text-muted-foreground">{burgerSalsas.length}/{MAX_SALSAS} elegidas</span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {burgerOpcionesSalsas.map(s => (
                  <ToggleChip
                    key={s}
                    label={s}
                    selected={burgerSalsas.includes(s)}
                    disabled={burgerSalsas.length >= MAX_SALSAS && !burgerSalsas.includes(s)}
                    onToggle={() => toggleSalsa(s)}
                  />
                ))}
              </div>
            </div>

            {(burgerRecetaExtras.length > 0 || ingredientesEspeciales.length > 0) && (
              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide text-amber-500">
                  <Star className="h-4 w-4" /> Extras
                </h4>
                <p className="mb-2 text-xs text-muted-foreground">
                  Sin límite. No cuentan para los 3 ingredientes estándar.
                </p>
                <div className="flex flex-wrap gap-2">
                  {burgerRecetaExtras.map((line) => (
                    <Badge
                      key={line.ingrediente_id}
                      variant={burgerExtrasReceta.includes(line.ingrediente_id) ? 'default' : 'outline'}
                      className={cn(
                        'cursor-pointer py-1.5 px-3',
                        burgerExtrasReceta.includes(line.ingrediente_id)
                          ? 'bg-amber-500 text-zinc-900 hover:bg-amber-400'
                          : 'border-border hover:border-amber-500 text-foreground',
                      )}
                      onClick={() => toggleBurgerExtraReceta(line.ingrediente_id)}
                    >
                      {opcionLabel(line)}
                      {(line.costo_adicional ?? 0) > 0 && (
                        <span className="ml-1 font-semibold">
                          + {formatCurrency(line.costo_adicional ?? 0)}
                        </span>
                      )}
                    </Badge>
                  ))}
                  {ingredientesEspeciales.map(esp => (
                    <Badge
                      key={esp.id}
                      variant={burgerEspeciales.includes(esp.id) ? 'default' : 'outline'}
                      className={cn(
                        'cursor-pointer py-1.5 px-3',
                        burgerEspeciales.includes(esp.id)
                          ? 'bg-amber-500 text-zinc-900 hover:bg-amber-400'
                          : 'border-border hover:border-amber-500 text-foreground'
                      )}
                      onClick={() => toggleEspecial(esp.id)}
                    >
                      {esp.nombre}
                      {esp.costoAdicional > 0 && (
                        <span className="ml-1 font-semibold">
                          + {formatCurrency(esp.costoAdicional)}
                        </span>
                      )}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="pos-nota-especial" className="mb-1.5 block text-sm font-medium text-amber-500">
                📝 Nota especial
              </label>
              <Textarea id="pos-nota-especial"
                value={burgerNotaEspecial}
                onChange={(e) => setBurgerNotaEspecial(e.target.value)}
                placeholder="Sin sal, bien cocida, sin gluten..."
                className="border-border bg-muted"
                rows={2}
              />
            </div>

            {burgerEspeciales.length > 0 && (
              <div className="space-y-1 rounded-lg bg-muted p-3 text-sm">
                <div className="flex justify-between text-muted-foreground">
                  <span>Precio base</span>
                  <span>{formatCurrency(selectedBurger?.precio || 0)}</span>
                </div>
                <div className="flex justify-between text-amber-500">
                  <span>Especiales</span>
                  <span>
                    +{formatCurrency(
                      burgerEspeciales.reduce((sum, id) => {
                        const esp = ingredientesEspeciales.find(i => i.id === id)
                        return sum + (Number(esp?.costoAdicional) || 0)
                      }, 0)
                    )}
                  </span>
                </div>
                <div className="flex justify-between border-t border-border pt-1 font-bold text-foreground">
                  <span>Total ítem</span>
                  <span>
                    {formatCurrency(
                      (selectedBurger?.precio || 0) +
                        burgerEspeciales.reduce((sum, id) => {
                          const esp = ingredientesEspeciales.find(i => i.id === id)
                          return sum + (Number(esp?.costoAdicional) || 0)
                        }, 0)
                    )}
                  </span>
                </div>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowBurgerDialog(false)
                setEditingItemId(null)
              }}
            >
              Cancelar
            </Button>
            <Button onClick={handleConfirmBurger} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
              {editingItemId ? 'Guardar cambios' : 'Confirmar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Generic item dialog ── */}
      <Dialog
        open={showItemDialog}
        onOpenChange={(v) => {
          setShowItemDialog(v)
          if (!v) setEditingItemId(null)
        }}
      >
        <DialogContent aria-describedby={undefined} className="border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              {editingItemId ? 'Editar' : 'Agregar'} {selectedItem?.nombre}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {selectedItem?.variantes && selectedItem.variantes.length > 0 && (
              <div>
                <label htmlFor="pos-tamano-variante" className="mb-2 block text-sm font-medium text-muted-foreground">Tamaño / Variante</label>
                <Select value={itemVariante} onValueChange={setItemVariante}>
                  <SelectTrigger id="pos-tamano-variante" className="border-border bg-muted">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {selectedItem.variantes.map(v => (
                      <SelectItem key={v.nombre} value={v.nombre}>
                        {v.nombre} — {formatCurrency(v.precio)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}

            <div>
              <span className="mb-2 block text-sm font-medium text-muted-foreground">Cantidad</span>
              <div className="flex items-center gap-4">
                <Button aria-label="Quitar una unidad" variant="outline" size="icon" onClick={() => setItemCantidad(Math.max(1, itemCantidad - 1))}>
                  <Minus className="h-4 w-4" />
                </Button>
                <span className="w-12 text-center text-xl font-bold text-foreground">{itemCantidad}</span>
                <Button aria-label="Agregar una unidad" variant="outline" size="icon" onClick={() => setItemCantidad(itemCantidad + 1)}>
                  <Plus className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div>
              <label htmlFor="pos-notas" className="mb-2 block text-sm font-medium text-muted-foreground">Notas</label>
              <Textarea id="pos-notas"
                value={itemNotas}
                onChange={(e) => setItemNotas(e.target.value)}
                placeholder="Ej: sin hielo, con limón..."
                className="border-border bg-muted"
                rows={2}
              />
            </div>

            {ingredientesEspeciales.length > 0 && (
              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-sm font-semibold uppercase tracking-wide text-amber-500">
                  <Star className="h-4 w-4" /> Ingredientes Especiales
                </h4>
                <div className="flex flex-wrap gap-2">
                  {ingredientesEspeciales.map(esp => (
                    <Badge
                      key={esp.id}
                      variant={itemEspeciales.includes(esp.id) ? 'default' : 'outline'}
                      className={cn(
                        'cursor-pointer py-1.5 px-3',
                        itemEspeciales.includes(esp.id)
                          ? 'bg-amber-500 text-zinc-900 hover:bg-amber-400'
                          : 'border-border hover:border-amber-500 text-foreground'
                      )}
                      onClick={() => toggleItemEspecial(esp.id)}
                    >
                      {esp.nombre}
                      {esp.costoAdicional > 0 && (
                        <span className="ml-1 font-semibold">
                          + {formatCurrency(esp.costoAdicional)}
                        </span>
                      )}
                    </Badge>
                  ))}
                </div>
              </div>
            )}

            <div>
              <label htmlFor="pos-nota-especial-2" className="mb-2 block text-sm font-medium text-amber-500">
                📝 Nota especial
              </label>
              <Textarea id="pos-nota-especial-2"
                value={itemNotaEspecial}
                onChange={(e) => setItemNotaEspecial(e.target.value)}
                placeholder="Sin sal, bien cocida, sin gluten..."
                className="border-border bg-muted"
                rows={2}
              />
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => {
                setShowItemDialog(false)
                setEditingItemId(null)
              }}
            >
              Cancelar
            </Button>
            <Button onClick={handleConfirmItem} className="bg-amber-500 text-zinc-900 hover:bg-amber-400">
              {editingItemId ? 'Guardar cambios' : 'Agregar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ── Discount dialog ── */}
      {/* Sesión 28 (W6): Enviar y Cobrar. Se monta al abrir, así su estado (método, referencia, efectivo) nace limpio en cada mesa. */}
      {showEnviarCobrar && currentComanda && (
        <DialogoEnviarCobrar
          comanda={currentComanda}
          pausado={showDescuentoDialog}
          onEnviar={() => handleEnviarCocina({ diferirCopias: true })}
          onAplicarDescuento={handleOpenDescuento}
          onCerrar={handleCerrarEnviarCobrar}
        />
      )}

      <Dialog open={showDescuentoDialog} onOpenChange={setShowDescuentoDialog}>
        <DialogContent aria-describedby={undefined} className="border-border bg-card">
          <DialogHeader>
            <DialogTitle className="text-foreground">
              {tieneDescuento ? 'Editar descuento' : 'Aplicar descuento'}
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {permisoActual && !permisoActual.puede && (
              <div className="rounded-md border border-amber-500/50 bg-amber-500/10 p-3 text-sm text-amber-200">
                Tu rol no puede aplicar descuentos. Necesitas autorización del administrador.
              </div>
            )}
            {permisoActual?.puede && (
              <div className="rounded-md border border-border bg-muted/50 p-3 text-xs text-muted-foreground">
                Tu límite como <span className="font-semibold text-foreground">{usuarioActual?.rol}</span>:{' '}
                <span className="font-semibold text-foreground">{permisoActual.limiteMax}%</span>. Si superas el límite o aplicas cortesía total se requerirá PIN del admin.
              </div>
            )}
            <div>
              <label htmlFor="pos-tipo" className="mb-2 block text-sm font-medium text-muted-foreground">Tipo</label>
              <Select value={descuentoTipo} onValueChange={(v) => setDescuentoTipo(v as TipoDescuento)}>
                <SelectTrigger id="pos-tipo" className="border-border bg-muted"><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="porcentaje">Porcentaje (%)</SelectItem>
                  <SelectItem value="monto_fijo">Monto fijo ($)</SelectItem>
                  <SelectItem value="cortesia_parcial">Cortesía parcial</SelectItem>
                  <SelectItem value="cortesia_total">Cortesía total</SelectItem>
                </SelectContent>
              </Select>
            </div>
            {descuentoTipo !== 'cortesia_total' && (
              <div>
                <label htmlFor="pos-valor" className="mb-2 block text-sm font-medium text-muted-foreground">
                  Valor {descuentoTipo === 'porcentaje' ? '(%)' : '($)'}
                </label>
                <Input id="pos-valor"
                  type="number"
                  value={descuentoValor}
                  onChange={(e) => setDescuentoValor(e.target.value)}
                  placeholder={descuentoTipo === 'porcentaje' ? 'Ej: 10' : 'Ej: 1000'}
                  className="border-border bg-muted"
                  min={0}
                  max={descuentoTipo === 'porcentaje' ? 100 : undefined}
                />
              </div>
            )}
            <div>
              <label htmlFor="pos-motivo" className="mb-2 block text-sm font-medium text-muted-foreground">
                Motivo {(esCortesia || permisoActual?.requiereMotivo || requiereAdmin) && <span className="text-red-400">*</span>}
              </label>
              <Textarea id="pos-motivo"
                value={descuentoMotivo}
                onChange={(e) => setDescuentoMotivo(e.target.value)}
                placeholder="Motivo del descuento..."
                className="border-border bg-muted"
              />
            </div>
            {requiereAdmin && valorEsValido && (
              <div className="rounded-md border border-red-500/50 bg-red-500/10 p-3">
                <p className="mb-2 text-sm font-medium text-red-200">
                  Requiere autorización del administrador
                </p>
                <Input aria-label="PIN del administrador"
                  type="password"
                  value={authPin}
                  onChange={(e) => setAuthPin(e.target.value)}
                  placeholder="PIN del administrador"
                  className="border-border bg-muted"
                  onKeyDown={(e) => e.key === 'Enter' && handleApplyDescuento()}
                />
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowDescuentoDialog(false)}>Cancelar</Button>
            <Button
              onClick={handleApplyDescuento}
              className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
            >
              {requiereAdmin ? 'Verificar y aplicar' : 'Aplicar'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintPreviewDialog
        open={showPrintDialog}
        onOpenChange={setShowPrintDialog}
        data={ticketDataActual}
        config={printConfig}
      />

      <Dialog open={showPrecuentaDialog} onOpenChange={setShowPrecuentaDialog}>
        <DialogContent aria-describedby={undefined} className="border-border bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Receipt className="h-5 w-5" /> Precuenta para el cliente
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Se imprimirá un documento informativo con todo lo consumido en {currentComanda?.mesaNombre || 'la mesa'}.
              {itemsEnPreparacion > 0 && (
                <> Se indicarán los {itemsEnPreparacion} {itemsEnPreparacion === 1 ? 'ítem' : 'ítems'} que aún están en preparación.</>
              )}
            </p>

            <div className={cn(
              'flex items-center justify-between rounded-lg border border-border p-3',
              !propinasHabilitadas && 'opacity-50',
            )}>
              <div className="space-y-0.5">
                <Label htmlFor="pos-incluir-propina" className="text-sm font-medium">Incluir propina</Label>
                <p className="text-xs text-muted-foreground">
                  {propinasHabilitadas
                    ? `Propina sugerida: ${formatCurrency(propinaMonto)}`
                    : 'Las propinas están deshabilitadas en Configuración'}
                </p>
              </div>
              <Switch id="pos-incluir-propina"
                checked={precuentaIncluirPropina && propinasHabilitadas}
                onCheckedChange={(v) => setPrecuentaIncluirPropina(!!v)}
                disabled={!propinasHabilitadas}
              />
            </div>

            <div className="space-y-1.5 rounded-lg bg-muted/50 p-3 text-sm">
              <div className="flex justify-between text-muted-foreground">
                <span>Subtotal</span><span>{formatCurrency(subtotal)}</span>
              </div>
              {descuentoMonto > 0 && (
                <div className="flex justify-between text-green-500">
                  <span>{descuentoLabel}</span>
                  <span>-{formatCurrency(descuentoMonto)}</span>
                </div>
              )}
              {impuestoMonto > 0 && (
                <div className="flex justify-between text-muted-foreground">
                  <span>Impuesto {preciosIncluyenIva ? 'incluido ' : ''}({tasaImpuesto}%)</span><span>{preciosIncluyenIva ? '' : '+'}{formatCurrency(impuestoMonto)}</span>
                </div>
              )}
              <div className="flex justify-between border-t border-border pt-2 text-sm font-semibold text-foreground">
                <span>Total</span><span>{formatCurrency(totalFiscal)}</span>
              </div>
              {precuentaIncluirPropina && propinaMonto > 0 && (
                <>
                  <div className="flex justify-between text-muted-foreground">
                    <span>Propina sugerida (sin IVA)</span>
                    <span>+{formatCurrency(propinaMonto)}</span>
                  </div>
                  <div className="flex justify-between border-t border-border pt-2 text-base font-bold text-foreground">
                    <span>Total sugerido a pagar</span>
                    <span>{formatCurrency(totalFiscal + precuentaPropina)}</span>
                  </div>
                  <p className="pt-1 text-[10px] italic text-muted-foreground">
                    La propina es sugerida y voluntaria.
                  </p>
                </>
              )}
            </div>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setShowPrecuentaDialog(false)}>
              Cancelar
            </Button>
            <Button
              onClick={handleEmitirPrecuenta}
              className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
            >
              <Printer className="mr-2 h-4 w-4" /> Emitir precuenta
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintPreviewDialog
        open={showPrecuentaPrintDialog}
        onOpenChange={setShowPrecuentaPrintDialog}
        data={ticketDataPrecuenta}
        config={printConfig}
      />

      <Dialog
        open={showKitchenIntentDialog}
        onOpenChange={(v) => {
          if (!v) handleSkipKitchenPrint()
          else setShowKitchenIntentDialog(v)
        }}
      >
        <DialogContent aria-describedby={undefined} className="border-border bg-card sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-foreground">
              <Printer className="h-5 w-5" /> ¿Imprimir tickets físicos?
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4 py-2">
            <p className="text-sm text-muted-foreground">
              Marca las copias que necesitas. Tu preferencia se guarda para la próxima comanda.
            </p>
            <div className="space-y-2">
              <label
                className={cn(
                  'flex items-center gap-3 rounded-lg border border-border p-3 transition-colors',
                  kitchenIntentCocina ? 'cursor-pointer hover:bg-muted/50' : 'opacity-50',
                )}
              >
                <Checkbox
                  checked={intentImprimirCocina}
                  onCheckedChange={(v) => setIntentImprimirCocina(!!v)}
                  disabled={!kitchenIntentCocina}
                />
                <div className="flex flex-1 items-center gap-2">
                  <ChefHat className="h-4 w-4 text-amber-500" />
                  <div>
                    <div className="text-sm font-medium">Cocina</div>
                    <div className="text-xs text-muted-foreground">
                      {kitchenIntentCocina
                        ? `${kitchenIntentCocina.items.length} ${
                            kitchenIntentCocina.items.length === 1 ? 'ítem' : 'ítems'
                          } para esta estación`
                        : 'Sin ítems para cocina en este envío'}
                    </div>
                  </div>
                </div>
              </label>
              <label
                className={cn(
                  'flex items-center gap-3 rounded-lg border border-border p-3 transition-colors',
                  kitchenIntentBar ? 'cursor-pointer hover:bg-muted/50' : 'opacity-50',
                )}
              >
                <Checkbox
                  checked={intentImprimirBar}
                  onCheckedChange={(v) => setIntentImprimirBar(!!v)}
                  disabled={!kitchenIntentBar}
                />
                <div className="flex flex-1 items-center gap-2">
                  <Wine className="h-4 w-4 text-amber-500" />
                  <div>
                    <div className="text-sm font-medium">Bar</div>
                    <div className="text-xs text-muted-foreground">
                      {kitchenIntentBar
                        ? `${kitchenIntentBar.items.length} ${
                            kitchenIntentBar.items.length === 1 ? 'ítem' : 'ítems'
                          } para esta estación`
                        : 'Sin ítems para bar en este envío'}
                    </div>
                  </div>
                </div>
              </label>
            </div>
            <p className="text-xs text-muted-foreground">
              Si normalmente no necesitas imprimir, déjalo desmarcado y se recordará. Puedes
              desactivar este recordatorio en Configuración → Impresión.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={handleSkipKitchenPrint}>
              No imprimir
            </Button>
            <Button
              onClick={handleConfirmKitchenPrint}
              disabled={!intentImprimirCocina && !intentImprimirBar}
              className="bg-amber-500 text-zinc-900 hover:bg-amber-400"
            >
              <Printer className="mr-2 h-4 w-4" />
              Imprimir
              {(() => {
                const n = (intentImprimirCocina ? 1 : 0) + (intentImprimirBar ? 1 : 0)
                return n > 1 ? ` ${n} copias` : ''
              })()}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PrintPreviewDialog
        open={showKitchenPrintDialog}
        onOpenChange={(v) => {
          setShowKitchenPrintDialog(v)
          if (!v) {
            setKitchenPrintTickets([])
            setKitchenIntentCocina(null)
            setKitchenIntentBar(null)
          }
        }}
        tickets={kitchenPrintTickets}
        config={printConfig}
        title="Copias para cocina y bar"
        closeLabel="Cerrar"
      />

      <EntregasDialog
        open={showEntregasDialog}
        onOpenChange={setShowEntregasDialog}
        items={itemsEntregaTracking}
        entregandoIds={entregandoIds}
        onMarcarEntregado={handleMarcarEntregado}
      />
    </>
  )
}

// ─────────────────────────────────────────────────────────
// ToggleChip: selectable ingredient / salsa chip
// ─────────────────────────────────────────────────────────
function ToggleChip({
  label, selected, disabled, onToggle
}: { label: string; selected: boolean; disabled: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onToggle}
      aria-pressed={selected}
      className={cn(
        'flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-sm transition-colors',
        selected
          ? 'border-amber-500 bg-amber-500/15 text-foreground font-medium'
          : 'border-border text-muted-foreground hover:border-muted-foreground',
        disabled && 'cursor-not-allowed opacity-40'
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          'flex h-4 w-4 shrink-0 items-center justify-center rounded border text-[10px] leading-none',
          selected
            ? 'border-amber-500 bg-amber-500 text-zinc-900'
            : 'border-border bg-background'
        )}
      >
        {selected && <span className="h-2 w-2 rounded-sm bg-zinc-900" />}
      </span>
      {label}
    </button>
  )
}

// ─────────────────────────────────────────────────────────
// ProductSection
// ─────────────────────────────────────────────────────────
function ProductSection({
  title,
  items,
  onSelect,
  icon,
}: {
  title: string
  items: Producto[]
  onSelect: (item: Producto) => void
  icon?: 'beer' | 'water' | 'martini'
}) {
  if (items.length === 0) return null

  const iconMap = {
    beer: <Beer className="h-4 w-4" />,
    water: <GlassWater className="h-4 w-4" />,
    martini: <Wine className="h-4 w-4" />,
  }

  return (
    <div>
      {title && (
        <div className="mb-2 flex items-center gap-2">
          {icon && <span className="text-amber-500">{iconMap[icon]}</span>}
          <h4 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide">{title}</h4>
        </div>
      )}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 md:grid-cols-2 lg:grid-cols-2 xl:grid-cols-3">
        {items.map((item) => (
          <Button
            key={item.id}
            variant="outline"
            disabled={(item.stock ?? 0) <= 0}
            className={cn(
              'h-auto min-h-[64px] md:min-h-[72px] flex-col items-start justify-start border-border p-3 text-left hover:border-amber-500 hover:bg-amber-500/10',
              (item.stock ?? 0) <= 0 && 'opacity-60'
            )}
            onClick={() => onSelect(item)}
          >
            <span className="flex w-full items-start justify-between gap-2 text-sm font-medium leading-tight text-foreground md:text-base">
              <span>{item.nombre}</span>
              {(item.stock ?? 0) <= 0 && (
                <span className="rounded bg-red-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-red-400">
                  Agotado
                </span>
              )}
            </span>
            <span className="mt-1 text-sm font-semibold text-amber-500">{formatCurrency(item.precio)}</span>
            {item.variantes && item.variantes.length > 0 && (
              <span className="mt-0.5 text-[10px] leading-tight text-muted-foreground">
                {item.variantes.map(v => v.nombre).join(' / ')}
              </span>
            )}
          </Button>
        ))}
      </div>
    </div>
  )
}

// ─────────────────────────────────────────────────────────
// EntregasButton: botón con badge contador de items listos
// ─────────────────────────────────────────────────────────
type EntregaPendiente = {
  comandaId: string
  itemId: string
  mesaNombre: string
  productoNombre: string
  cantidad: number
  categoria: string
  variante?: string
  ingredientesEstandar: string[]
  ingredientesEspeciales: { nombre: string }[]
  notaEspecial?: string
  notas?: string
  estado: 'listo' | 'entregado'
}

function EntregasButton({ count, onClick }: { count: number; onClick: () => void }) {
  return (
    <Button
      variant={count > 0 ? 'default' : 'outline'}
      size="sm"
      onClick={onClick}
      className={cn(
        'relative gap-2',
        count > 0
          ? 'bg-green-700 text-white hover:bg-green-800 animate-pulse'
          : 'border-border'
      )}
    >
      <Receipt className="h-4 w-4" />
      <span>Para entregar</span>
      <Badge
        variant="secondary"
        className={cn(
          'ml-1 px-2 text-xs',
          count > 0 ? 'bg-white text-green-700' : 'bg-muted text-muted-foreground'
        )}
      >
        {count}
      </Badge>
    </Button>
  )
}

// ─────────────────────────────────────────────────────────
// EntregasDialog: lista de productos listos para entregar
// ─────────────────────────────────────────────────────────
function EntregasDialog({
  open,
  onOpenChange,
  items,
  entregandoIds,
  onMarcarEntregado,
}: {
  open: boolean
  onOpenChange: (v: boolean) => void
  items: EntregaPendiente[]
  entregandoIds: Set<string>
  onMarcarEntregado: (comandaId: string, itemId: string) => Promise<void>
}) {
  const esBar = (cat: string) => CATEGORIAS_BAR.includes(cat)

  const porMesa = items.reduce<Record<string, EntregaPendiente[]>>((acc, it) => {
    acc[it.mesaNombre] ||= []
    acc[it.mesaNombre].push(it)
    return acc
  }, {})
  for (const m of Object.keys(porMesa)) {
    porMesa[m].sort((a, b) => {
      if (a.estado === b.estado) return 0
      return a.estado === 'listo' ? -1 : 1
    })
  }
  const mesas = Object.keys(porMesa).sort()
  const pendientes = items.filter((it) => it.estado === 'listo').length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl max-h-[85vh] overflow-hidden flex flex-col">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5 text-green-600" />
            Productos para entregar
            <Badge variant="outline" className="ml-2 border-green-500/60 text-green-700">
              {pendientes} por entregar
            </Badge>
          </DialogTitle>
        </DialogHeader>

        <div className="flex-1 overflow-y-auto -mx-6 px-6">
          {items.length === 0 ? (
            <div className="py-12 text-center text-muted-foreground">
              <Receipt className="mx-auto mb-2 h-10 w-10 opacity-40" />
              <p>No hay productos listos en este momento.</p>
              <p className="text-xs mt-1">Cuando cocina o bar marquen un ítem como Listo, aparecerá acá.</p>
            </div>
          ) : (
            <div className="space-y-5">
              {mesas.map((mesaNombre) => (
                <div key={mesaNombre}>
                  <h4 className="text-sm font-bold text-foreground mb-2">{mesaNombre}</h4>
                  <ul className="space-y-2">
                    {porMesa[mesaNombre].map((it) => {
                      const yaEntregado = it.estado === 'entregado'
                      const trabajando = entregandoIds.has(it.itemId)
                      return (
                        <li
                          key={it.itemId}
                          className={cn(
                            'rounded-lg border p-3 transition-colors',
                            yaEntregado
                              ? 'border-border bg-muted/40 opacity-75'
                              : 'border-green-500/40 bg-green-500/5'
                          )}
                        >
                          <div className="flex items-start justify-between gap-3">
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <span
                                  className={cn(
                                    'font-semibold',
                                    yaEntregado
                                      ? 'text-muted-foreground line-through'
                                      : 'text-foreground'
                                  )}
                                >
                                  {it.cantidad}× {it.productoNombre}
                                </span>
                                {it.variante && (
                                  <span className="text-xs text-muted-foreground">({it.variante})</span>
                                )}
                                <Badge
                                  variant="outline"
                                  className={cn(
                                    'text-[10px]',
                                    esBar(it.categoria)
                                      ? 'border-blue-500/50 text-blue-600'
                                      : 'border-amber-500/50 text-amber-600'
                                  )}
                                >
                                  {esBar(it.categoria) ? 'Bar' : 'Cocina'}
                                </Badge>
                                {yaEntregado && (
                                  <Badge className="bg-emerald-700 text-white text-[10px]">
                                    <Check className="mr-1 h-3 w-3" />
                                    Entregado
                                  </Badge>
                                )}
                              </div>
                              {!yaEntregado && it.ingredientesEstandar.length > 0 && (
                                <p className="text-xs text-muted-foreground mt-1">
                                  + {it.ingredientesEstandar.join(', ')}
                                </p>
                              )}
                              {!yaEntregado && it.ingredientesEspeciales.length > 0 && (
                                <p className="text-xs text-amber-600 mt-1">
                                  ⭐ {it.ingredientesEspeciales.map((e) => e.nombre).join(', ')}
                                </p>
                              )}
                              {!yaEntregado && it.notaEspecial && (
                                <p className="text-xs text-amber-600 mt-1">📝 {it.notaEspecial}</p>
                              )}
                              {!yaEntregado && it.notas && (
                                <p className="text-xs italic text-muted-foreground mt-1">Nota: {it.notas}</p>
                              )}
                            </div>
                            {yaEntregado ? (
                              <Button
                                size="sm"
                                variant="outline"
                                disabled
                                className="shrink-0 cursor-default border-emerald-600/40 text-emerald-700 opacity-90"
                              >
                                <Check className="mr-1 h-4 w-4" />
                                Ya entregado
                              </Button>
                            ) : (
                              <Button
                                size="sm"
                                disabled={trabajando}
                                onClick={() => onMarcarEntregado(it.comandaId, it.itemId)}
                                className="bg-green-700 text-white hover:bg-green-800 shrink-0"
                              >
                                {trabajando ? '…' : 'Entregado'}
                              </Button>
                            )}
                          </div>
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ))}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cerrar
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
