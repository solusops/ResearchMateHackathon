import { useCallback, useEffect, useSyncExternalStore } from "react"
import type { CompositionPayload, CompositionSpec, ExpressionProgram, RuntimeCheckpoint, RuntimeScalar } from "../../types"
import { API_BASE } from "../../lib/apiBase"

export interface RuntimeSnapshot {
  revision: number
  values: Record<string, RuntimeScalar>
  derived: Record<string, number>
  validationError: string
  selection: string
  checkpointRevision: number
}

function evaluate(program: ExpressionProgram, values: Record<string, RuntimeScalar>): number {
  const computed = new Map<string, number>()
  for (const instruction of program.instructions) {
    const args = instruction.args.map((id) => {
      const value = computed.get(id)
      if (value === undefined) throw new Error(`Missing expression input ${id}`)
      return value
    })
    let result = 0
    switch (instruction.op) {
      case "constant": result = Number(instruction.value); break
      case "variable": result = instruction.name === "pi" ? Math.PI : Number(values[instruction.name]); break
      case "negate": result = -args[0]; break
      case "add": result = args[0] + args[1]; break
      case "subtract": result = args[0] - args[1]; break
      case "multiply": result = args[0] * args[1]; break
      case "divide": result = args[0] / args[1]; break
      case "power": result = args[0] ** args[1]; break
      case "sin": result = Math.sin(args[0]); break
      case "cos": result = Math.cos(args[0]); break
      case "tan": result = Math.tan(args[0]); break
      case "sqrt": result = Math.sqrt(args[0]); break
      case "abs": result = Math.abs(args[0]); break
      case "exp": result = Math.exp(args[0]); break
      case "log": result = Math.log(args[0]); break
      case "min": result = Math.min(...args); break
      case "max": result = Math.max(...args); break
    }
    if (!Number.isFinite(result)) throw new Error("A derived value became non-finite")
    computed.set(instruction.instruction_id, result)
  }
  const result = computed.get(program.result_id)
  if (result === undefined) throw new Error("Expression result is missing")
  return result
}

class CompositionRuntime {
  readonly spec: CompositionSpec
  readonly key: string
  private projectId: string
  private lessonId: string
  private listeners = new Set<() => void>()
  private persistTimer = 0
  private snapshot: RuntimeSnapshot

  constructor(key: string, payload: CompositionPayload, projectId: string, lessonId: string) {
    this.key = key
    this.projectId = projectId
    this.lessonId = lessonId
    this.spec = payload.spec
    const values = Object.fromEntries(payload.spec.parameters.map((parameter) => [parameter.parameter_id, parameter.initial_value]))
    Object.assign(values, payload.checkpoint?.parameter_values || {})
    this.snapshot = {
      revision: payload.checkpoint?.parameter_revision || 0,
      values,
      derived: this.derive(values),
      validationError: "",
      selection: "",
      checkpointRevision: payload.checkpoint?.checkpoint_revision || 0,
    }
  }

  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => this.listeners.delete(listener) }
  getSnapshot = () => this.snapshot
  private emit() { this.listeners.forEach((listener) => listener()) }

  private derive(values: Record<string, RuntimeScalar>) {
    const environment = { ...values }
    const derived: Record<string, number> = {}
    for (const item of this.spec.derived_values) {
      const result = evaluate(item.program, environment)
      derived[item.value_id] = result
      environment[item.value_id] = result
    }
    return derived
  }

  transact(changes: Record<string, RuntimeScalar>) {
    try {
      const values = { ...this.snapshot.values, ...changes }
      for (const [id, value] of Object.entries(changes)) {
        const parameter = this.spec.parameters.find((item) => item.parameter_id === id)
        if (!parameter) throw new Error(`Unknown parameter ${id}`)
        if (parameter.value_type === "boolean" && typeof value !== "boolean") throw new Error(`${parameter.label} must be true or false`)
        if (parameter.value_type === "scalar" || parameter.value_type === "integer") {
          const number = Number(value)
          if (!Number.isFinite(number)) throw new Error(`${parameter.label} must be finite`)
          const { minimum, maximum, exclusive_minimum, exclusive_maximum } = parameter.constraints
          if (minimum !== null && (number < minimum || (exclusive_minimum && number === minimum))) throw new Error(`${parameter.label} is below its range`)
          if (maximum !== null && (number > maximum || (exclusive_maximum && number === maximum))) throw new Error(`${parameter.label} is above its range`)
        }
      }
      const shape = this.spec.panels.find((panel) => panel.kind === "three_scene" && panel.geometry.kind === "registered" && panel.geometry.operator === "prolate_spheroid")
      if (shape?.kind === "three_scene" && shape.geometry.kind === "registered") {
        const a = Number(values[shape.geometry.parameter_bindings.majorSemiAxis])
        const b = Number(values[shape.geometry.parameter_bindings.equatorialSemiAxis])
        if (!(a > b && b > 0)) throw new Error("A prolate spheroid requires a > b > 0")
      }
      this.snapshot = { ...this.snapshot, revision: this.snapshot.revision + 1, values, derived: this.derive(values), validationError: "" }
      this.emit()
      this.scheduleCheckpoint()
      return true
    } catch (error) {
      this.snapshot = { ...this.snapshot, validationError: error instanceof Error ? error.message : "Parameter update failed" }
      this.emit()
      return false
    }
  }

  setSelection(selection: string) {
    this.snapshot = { ...this.snapshot, selection }
    this.emit()
  }

  private scheduleCheckpoint() {
    if (!this.projectId || !this.lessonId) return
    window.clearTimeout(this.persistTimer)
    this.persistTimer = window.setTimeout(() => void this.persist(), 700)
  }

  private async persist() {
    const sentRevision = this.snapshot.revision
    try {
      const response = await fetch(`${API_BASE}/api/visual-lessons/${encodeURIComponent(this.projectId)}/${encodeURIComponent(this.lessonId)}/checkpoint`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          base_checkpoint_revision: this.snapshot.checkpointRevision,
          parameter_revision: sentRevision,
          parameter_values: this.snapshot.values,
          compiler_versions: { composition: this.spec.compiler_version, geometry: this.spec.operator_registry_version },
        }),
      })
      if (!response.ok) {
        if (response.status === 409) this.snapshot = { ...this.snapshot, validationError: "A newer saved visualization state exists. Reload to reconcile it." }
        this.emit()
        return
      }
      const checkpoint = await response.json() as RuntimeCheckpoint
      if (sentRevision <= this.snapshot.revision) this.snapshot = { ...this.snapshot, checkpointRevision: checkpoint.checkpoint_revision }
      this.emit()
    } catch {
      this.snapshot = { ...this.snapshot, validationError: "The current interaction is available locally but could not be checkpointed." }
      this.emit()
    }
  }
}

const runtimes = new Map<string, CompositionRuntime>()

export function useCompositionRuntime(payload: CompositionPayload, projectId: string, lessonId: string) {
  const key = lessonId || `${projectId}:${payload.spec.created_at}`
  let runtime = runtimes.get(key)
  if (!runtime) {
    runtime = new CompositionRuntime(key, payload, projectId, lessonId)
    runtimes.set(key, runtime)
  }
  const snapshot = useSyncExternalStore(runtime.subscribe, runtime.getSnapshot, runtime.getSnapshot)
  useEffect(() => () => { /* Runtime intentionally survives inline/fullscreen remounts. */ }, [])
  const transact = useCallback((changes: Record<string, RuntimeScalar>) => runtime!.transact(changes), [runtime])
  const setSelection = useCallback((selection: string) => runtime!.setSelection(selection), [runtime])
  return { runtime, snapshot, transact, setSelection }
}

export { evaluate as evaluateExpressionProgram }
