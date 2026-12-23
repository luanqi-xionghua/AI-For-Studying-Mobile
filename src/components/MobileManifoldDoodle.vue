<script setup lang="ts">
/**
 * 竖屏省电版 3D 流形 / 神经网络 / 数学场景动态背景（源自桌面端 ManifoldDoodle.vue）。
 * 针对手机端专项优化：全屏居中无侧栏偏移、24 FPS 省电调度、软键盘/弹窗/切后台自动停帧、单条底部柔光旁注。
 */
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import {
  manifoldById, nextManifold, buildMesh, THEOREMS,
  type Mesh, type Note as Knowledge, type Visual, type Vec,
} from '../sketch/manifolds.ts'
import { networkById, ML_FACTS, type Graph } from '../sketch/networks.ts'
import { sketchById, type Painter, type Sketch, resetSprites } from '../sketch/scenes.ts'
import { registerAppStateListener } from '../core/platform.ts'

const props = defineProps<{ shapes: string[]; paused?: boolean }>()

const canvas = ref<HTMLCanvasElement>()
const current = ref<string>()
const activeNote = ref<{ key: number; text: string; leaving: boolean } | null>(null)

const PERIOD = 240_000
const DRAW_IN = 2600
const TARGET_FRAME_MS = 1000 / 24
const NOTE_EVERY = 11_000
const NOTE_STAYS = 18_000
const RECENT = 36
const STEP = 5200
const REST = 5000
const SURFACE_VISUALS: Visual[] = ['tangent', 'basis', 'normal', 'metric', 'chart', 'stokes', 'field', 'curve', 'geodesic', 'exp', 'transport', 'curvature', 'principal']
const CURVE_VISUALS: Visual[] = ['field', 'curve']

let mesh: Mesh | undefined
let graph: Graph | undefined
let sketch: Sketch | undefined
let painter: Painter | undefined
let baseTilt = .42
let jitter: Float32Array | undefined
let frame = 0, last = 0, start = 0, drawnAt = 0
let width = 0, height = 0, fullWidth = 0, fullHeight = 0
let disposed = false
let switchTimer: ReturnType<typeof setTimeout> | undefined
let noteTimer: ReturnType<typeof setTimeout> | undefined
let noteKey = 0
let bag: Knowledge[] = []
const recent: string[] = []
let ink = '#5e5040', red = '#c96442', paper = '#f5f4ed', hand = "'Anthropic Serif', Georgia, serif"
const reduced = typeof window !== 'undefined' && typeof window.matchMedia === 'function'
  ? window.matchMedia('(prefers-reduced-motion: reduce)')
  : { matches: false }
const timers = new Set<ReturnType<typeof setTimeout>>()

type Drawing = { visual: Visual; patch: number; u: number; v: number; curve: number; t: number; born: number; fading: number }
let drawing: Drawing | undefined

type Training = { from: Float32Array; to: Float32Array; flash: Uint8Array; step: number; losses: number[] }
let training: Training | undefined

let appActive = true
let keyboardOpen = false
let baseViewportHeight = typeof window !== 'undefined' ? window.innerHeight : 800
let paused = false
let pausedAt = 0

function seeded(count: number) {
  let seed = 7
  const out = new Float32Array(count * 4)
  for (let k = 0; k < out.length; k++) {
    seed = (seed * 16807) % 2147483647
    out[k] = (seed / 2147483647 - .5) * 1.4
  }
  return out
}

function later(cb: () => void, delay: number) {
  const timer = setTimeout(() => { timers.delete(timer); cb() }, delay)
  timers.add(timer)
  return timer
}

function shouldPause(): boolean {
  return Boolean(props.paused) || !appActive || keyboardOpen || document.hidden
}

function syncPause() {
  const want = shouldPause()
  if (want === paused) return
  paused = want
  if (want) {
    pausedAt = performance.now()
    halt()
    clearTimeout(switchTimer)
    clearTimeout(noteTimer)
    noteTimer = undefined
  } else {
    const now = performance.now()
    const gap = now - pausedAt
    start += gap
    drawnAt = Math.min(now, drawnAt + gap)
    last = 0
    scheduleSwitch()
    if (!noteTimer && !disposed) noteTimer = setTimeout(nextNote, NOTE_EVERY / 2)
    run()
  }
}

function choose(id: string | undefined) {
  if (!id || id === 'racks') return
  const manifold = manifoldById(id)
  const network = networkById(id)
  const other = sketchById(id)
  if (!manifold && !network && (!other || other.offscreen)) return
  current.value = id
  mesh = manifold ? buildMesh(manifold) : undefined
  graph = network ? network.build() : undefined
  training = graph ? newTraining(graph) : undefined
  sketch = other
  painter = other?.create()
  baseTilt = other?.tilt ?? manifold?.tilt ?? (network ? .32 : .42)
  jitter = seeded(mesh ? mesh.points.length / 3 : graph ? graph.nodes.length / 3 : 1)
  drawnAt = performance.now()
  bag = []
  if (drawing) drawing.fading = drawnAt
  if (activeNote.value) activeNote.value.leaving = true
  scheduleSwitch()
  run()
}

function scheduleSwitch() {
  clearTimeout(switchTimer)
  const usable = props.shapes.filter(id => id !== 'racks')
  if (usable.length < 2 || reduced.matches) return
  switchTimer = setTimeout(() => choose(nextManifold(usable, current.value)), 240_000 + Math.random() * 240_000)
}

function resize() {
  const element = canvas.value
  if (!element) return
  const box = element.getBoundingClientRect()
  fullWidth = box.width
  fullHeight = box.height
  width = fullWidth
  height = fullHeight
  const pxW = Math.max(1, Math.round(fullWidth))
  const pxH = Math.max(1, Math.round(fullHeight))
  if (element.width !== pxW) element.width = pxW
  if (element.height !== pxH) element.height = pxH
}

function readInk() {
  const style = getComputedStyle(document.documentElement)
  ink = style.getPropertyValue('--pencil').trim() || '#5e5040'
  red = style.getPropertyValue('--red-pencil').trim() || '#c96442'
  paper = style.getPropertyValue('--doodle-paper').trim() || style.getPropertyValue('--canvas').trim() || '#f5f4ed'
  hand = style.getPropertyValue('--doodle-font').trim() || "'Anthropic Serif', Georgia, serif"
}

const add = (a: Vec, b: Vec): Vec => [a[0] + b[0], a[1] + b[1], a[2] + b[2]]
const sub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const scale = (a: Vec, s: number): Vec => [a[0] * s, a[1] * s, a[2] * s]
const dot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross = (a: Vec, b: Vec): Vec => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: Vec): Vec => scale(a, 1 / (Math.hypot(...a) || 1))

type Project = (x: number, y: number, z: number) => [number, number, number]

function draw(now: number) {
  const element = canvas.value
  const context = element?.getContext('2d')
  if (!element || !context || !jitter || (!mesh && !graph && !painter)) return
  const angle = reduced.matches ? .6 : ((now - start) / PERIOD) * Math.PI * 2
  const tilt = baseTilt + Math.sin(angle * .5) * .05
  const ca = Math.cos(angle), sa = Math.sin(angle), ct = Math.cos(tilt), st = Math.sin(tilt)
  const size = Math.min(width * .78, height * .44) * (sketch?.zoom ?? (graph ? .66 : .52))
  const cx = width * .5
  const cy = height * .58
  const camera = sketch?.camera ?? (graph ? 5 : 3.4)
  const project: Project = (x, y, z) => {
    const x1 = x * ca + z * sa
    const z1 = -x * sa + z * ca
    const y2 = y * ct - z1 * st
    const z2 = y * st + z1 * ct
    const perspective = camera / (camera + z2)
    return [cx + x1 * size * perspective, cy - y2 * size * perspective, (1 - z2) / 2]
  }
  context.setTransform(1, 0, 0, 1, 0, 0)
  context.clearRect(0, 0, fullWidth, fullHeight)
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = ink

  const reveal = reduced.matches ? 1 : Math.min(1, (now - drawnAt) / DRAW_IN)
  if (mesh) drawMesh(context, mesh, project, reveal)
  else if (graph && training) drawNetwork(context, graph, training, project, reveal, now)
  else if (painter) {
    painter({
      context, project, t: reduced.matches ? 20_000 : Math.max(0, now - drawnAt),
      fade: reveal, ink, red, paper, hand, width, height, size, camera,
      full: { x: 0, y: 0, w: fullWidth, h: fullHeight },
      grid: { size: 24, x: 0, y: 0 },
    })
  }
  if (mesh && drawing && reveal >= 1) drawVisual(context, drawing, now, project)
  context.globalAlpha = 1
}

function drawMesh(context: CanvasRenderingContext2D, { points, lines, closed }: Mesh, project: Project, reveal: number) {
  const count = points.length / 3
  const sx = new Float32Array(count), sy = new Float32Array(count), depth = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const [x, y, d] = project(points[k * 3]!, points[k * 3 + 1]!, points[k * 3 + 2]!)
    sx[k] = x; sy[k] = y; depth[k] = d
  }
  const visible = Math.ceil(lines.length * reveal)
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()]
  for (let l = 0; l < visible; l++) {
    const line = lines[l]!, steps = closed[l] ? line.length : line.length - 1
    for (let s = 0; s < steps; s++) {
      const a = line[s]!, b = line[(s + 1) % line.length]!
      const path = paths[Math.min(3, Math.max(0, Math.floor((depth[a]! + depth[b]!) * 2)))]!
      path.moveTo(sx[a]! + jitter![a * 4]!, sy[a]! + jitter![a * 4 + 1]!)
      path.lineTo(sx[b]! + jitter![b * 4]!, sy[b]! + jitter![b * 4 + 1]!)
    }
  }
  paths.forEach((path, level) => {
    context.globalAlpha = .05 + level * .07
    context.lineWidth = .85 + level * .1
    context.stroke(path)
  })
}

const FLASH_RISE = 120, FLASH_FADE = 700

function newTraining(net: Graph): Training {
  const from = initialWeights(net)
  const st: Training = { from, to: from, flash: new Uint8Array(from.length), step: 0, losses: [] }
  planUpdate(net, st)
  return st
}

function initialWeights(net: Graph) {
  return net.attention
    ? attentionWeights(net, 1)
    : Float32Array.from({ length: net.edges.length / 2 }, () => Math.random() * 2 - 1)
}

function attentionWeights(net: Graph, sharpness: number) {
  const tokens = net.attention!.tokens
  const out = new Float32Array(net.edges.length / 2)
  for (let m = 0; m < net.attention!.rows * 2; m++) {
    for (let i = 0; i < tokens; i++) {
      const logits = Array.from({ length: tokens }, (_, j) => (Math.random() * 2 + (i === j ? .8 : 0)) * sharpness)
      const max = Math.max(...logits), exps = logits.map(v => Math.exp(v - max)), sum = exps.reduce((x, y) => x + y, 0)
      exps.forEach((v, j) => { out[m * tokens * tokens + i * tokens + j] = Math.min(1, v / sum * tokens * .7) })
    }
  }
  return out
}

function planUpdate(net: Graph, st: Training) {
  const rate = Math.max(.16, .55 / Math.sqrt(st.step + 1))
  st.to = net.attention
    ? attentionWeights(net, 1 + Math.min(2.5, st.step / 25))
    : Float32Array.from(st.from, w => Math.max(-1, Math.min(1, w + (Math.random() * 2 - 1) * rate)))
  const gains = Float32Array.from(st.to, (w, e) => Math.abs(w) - Math.abs(st.from[e]!))
  const sizes = new Uint16Array(net.stages), taken = new Uint16Array(net.stages)
  for (const stage of net.stage) sizes[stage]++
  st.flash = new Uint8Array(gains.length)
  for (const e of Array.from(gains.keys()).sort((a, b) => gains[b]! - gains[a]!)) {
    const stage = net.stage[e]!
    if (gains[e]! < .06) break
    if (taken[stage]! >= Math.min(12, Math.max(3, Math.ceil(sizes[stage]! * .1)))) continue
    taken[stage]++
    st.flash[e] = 1
  }
}

function stepTraining(net: Graph, st: Training) {
  st.step++
  st.from = st.to
  const loss = 2.3 * Math.exp(-st.step / 22) + .18 + (Math.random() - .5) * .16 * Math.exp(-st.step / 60)
  st.losses.push(Math.max(.05, loss))
  if (st.losses.length > 100) st.losses.shift()
  planUpdate(net, st)
}

function drawNetwork(context: CanvasRenderingContext2D, net: Graph, st: Training, project: Project, reveal: number, now: number) {
  const elapsed = now - drawnAt
  const step = Math.floor(elapsed / (STEP + REST))
  while (st.step < step) stepTraining(net, st)
  const time = elapsed % (STEP + REST)
  const forward = time < STEP / 2, resting = time >= STEP
  const backTime = forward ? 0 : time - STEP / 2
  const back = Math.min(1, backTime / (STEP / 2))
  const progress = forward ? time / (STEP / 2) : back
  const stageStart = (stage: number) => (net.stages - 1 - stage) / net.stages
  const count = net.nodes.length / 3
  const sx = new Float32Array(count), sy = new Float32Array(count), depth = new Float32Array(count)
  for (let k = 0; k < count; k++) {
    const [x, y, d] = project(net.nodes[k * 3]!, net.nodes[k * 3 + 1]!, net.nodes[k * 3 + 2]!)
    sx[k] = x + jitter![k * 4]!; sy[k] = y + jitter![k * 4 + 1]!; depth[k] = d
  }
  const edges = net.edges.length / 2, visible = Math.ceil(edges * reveal)
  const paths = [new Path2D(), new Path2D(), new Path2D(), new Path2D()]
  const flashes = [new Path2D(), new Path2D(), new Path2D()]
  const updated = (e: number) => forward ? 0 : Math.max(0, Math.min(1, (back - stageStart(net.stage[e]!)) * net.stages))
  const weight = (e: number) => { const u = updated(e); return Math.abs(st.from[e]! + (st.to[e]! - st.from[e]!) * u * u * (3 - 2 * u)) }
  const flash = (e: number) => {
    if (forward || !st.flash[e]) return 0
    const since = backTime - stageStart(net.stage[e]!) * STEP / 2
    return since < 0 ? 0 : since < FLASH_RISE ? since / FLASH_RISE : Math.max(0, 1 - (since - FLASH_RISE) / FLASH_FADE)
  }
  const curve = (path: Path2D, e: number, a: number, b: number) => {
    const bend = net.bend[e]!
    if (!bend) { path.moveTo(sx[a]!, sy[a]!); path.lineTo(sx[b]!, sy[b]!); return }
    const mid = (k: number) => (net.nodes[a * 3 + k]! + net.nodes[b * 3 + k]!) / 2
    const [mx, my] = project(mid(0), mid(1), mid(2) + bend)
    path.moveTo(sx[a]!, sy[a]!); path.quadraticCurveTo(2 * mx - (sx[a]! + sx[b]!) / 2, 2 * my - (sy[a]! + sy[b]!) / 2, sx[b]!, sy[b]!)
  }
  for (let e = 0; e < visible; e++) {
    const a = net.edges[e * 2]!, b = net.edges[e * 2 + 1]!
    const glow = reduced.matches ? 0 : flash(e)
    if (glow > .05) { curve(flashes[Math.min(2, Math.floor(glow * 3))]!, e, a, b); continue }
    const level = Math.min(3, Math.floor(weight(e) * 3 + (depth[a]! + depth[b]!) * .3))
    curve(paths[level]!, e, a, b)
  }
  paths.forEach((p, level) => { context.globalAlpha = .016 + level * .026; context.lineWidth = .6 + level * .18; context.stroke(p) })
  flashes.forEach((p, level) => { context.globalAlpha = .1 + level * .09; context.lineWidth = 1 + level * .2; context.stroke(p) })

  context.globalAlpha = .22; context.lineWidth = 1
  const circles = new Path2D()
  for (let k = 0; k < count; k++) { circles.moveTo(sx[k]! + 2.8, sy[k]!); circles.arc(sx[k]!, sy[k]!, 2.8, 0, Math.PI * 2) }
  context.stroke(circles)
  if (reveal < 1 || reduced.matches || resting) return

  const active = forward ? Math.floor(progress * net.stages) : net.stages - 1 - Math.floor(progress * net.stages)
  const within = (progress * net.stages) % 1
  context.fillStyle = forward ? ink : red
  context.globalAlpha = .4
  const dots = new Path2D()
  let shown = 0
  for (let e = 0; e < edges && shown < 60; e++) {
    if (net.stage[e] !== active || weight(e) < .35) continue
    if ((e * 7) % 3 && edges > 260) continue
    const a = net.edges[e * 2]!, b = net.edges[e * 2 + 1]!
    const t = forward ? within : 1 - within
    const x = sx[a]! + (sx[b]! - sx[a]!) * t, y = sy[a]! + (sy[b]! - sy[a]!) * t
    dots.moveTo(x + 2, y); dots.arc(x, y, 2, 0, Math.PI * 2)
    shown++
  }
  context.fill(dots)
}

type Surface = (u: number, v: number) => Vec
type Domain = { u: [number, number]; v: [number, number]; wrapU?: boolean; wrapV?: boolean }
const wrap = (value: number, [low, high]: [number, number]) => low + ((((value - low) % (high - low)) + (high - low)) % (high - low))
const partials = (f: Surface, domain: Domain, u: number, v: number) => {
  const du = (domain.u[1] - domain.u[0]) * 1e-3, dv = (domain.v[1] - domain.v[0]) * 1e-3
  return [scale(sub(f(u + du, v), f(u - du, v)), 1 / (2 * du)), scale(sub(f(u, v + dv), f(u, v - dv)), 1 / (2 * dv))] as const
}
const normalAt = (f: Surface, domain: Domain, u: number, v: number) => { const [fu, fv] = partials(f, domain, u, v); return unit(cross(fu, fv)) }

function geodesic(f: Surface, domain: Domain, u: number, v: number, direction: Vec, length: number, steps = 28): Vec[] {
  const points = [f(u, v)], h = length / steps
  let d = direction
  for (let k = 0; k < steps; k++) {
    const [fu, fv] = partials(f, domain, u, v)
    const E = dot(fu, fu), F = dot(fu, fv), G = dot(fv, fv), det = E * G - F * F
    if (!(det > 1e-12)) break
    const x = dot(fu, d) * h, y = dot(fv, d) * h
    u += (G * x - F * y) / det; v += (E * y - F * x) / det
    if (domain.wrapU) u = wrap(u, domain.u)
    if (domain.wrapV) v = wrap(v, domain.v)
    if (u < domain.u[0] || u > domain.u[1] || v < domain.v[0] || v > domain.v[1]) break
    const n = normalAt(f, domain, u, v)
    d = unit(sub(d, scale(n, dot(d, n))))
    points.push(f(u, v))
  }
  return points
}

function drawVisual(context: CanvasRenderingContext2D, item: Drawing, now: number, project: Project) {
  if (!mesh) return
  const fadeIn = Math.min(1, (now - item.born) / 2400)
  const fadeOut = item.fading ? Math.max(0, 1 - (now - item.fading) / 2400) : 1
  const alpha = fadeIn * fadeOut * .45
  if (alpha <= 0) { if (drawing === item) drawing = undefined; return }
  const P = (p: Vec) => project(p[0], p[1], p[2])
  context.save()
  context.globalAlpha = alpha
  context.strokeStyle = red
  context.fillStyle = red
  context.lineWidth = 1.4
  context.font = `14px ${hand}`
  const line = (pts: Vec[], close = false, dashed = false) => {
    context.setLineDash(dashed ? [4, 4] : [])
    context.beginPath()
    pts.forEach((p, k) => { const [x, y] = P(p); if (k) context.lineTo(x, y); else context.moveTo(x, y) })
    if (close) context.closePath()
    context.stroke()
    context.setLineDash([])
  }
  const arrow = (from: Vec, to: Vec, label?: string) => {
    const [x0, y0] = P(from), [x1, y1] = P(to)
    context.beginPath(); context.moveTo(x0, y0); context.lineTo(x1, y1); context.stroke()
    const ang = Math.atan2(y1 - y0, x1 - x0), head = 6
    context.beginPath()
    context.moveTo(x1 - head * Math.cos(ang - .45), y1 - head * Math.sin(ang - .45))
    context.lineTo(x1, y1)
    context.lineTo(x1 - head * Math.cos(ang + .45), y1 - head * Math.sin(ang + .45))
    context.stroke()
    if (label) context.fillText(label, x1 + 4 * Math.cos(ang) + 2, y1 + 4 * Math.sin(ang) + 4)
  }

  if (mesh.curves.length) {
    const c = mesh.curves[item.curve % mesh.curves.length]!
    line(Array.from({ length: 49 }, (_, k) => c(k / 48 * Math.PI * 2)), true)
    context.restore()
    return
  }

  const f = mesh.surface[item.patch % mesh.surface.length]!
  const domain = mesh.domains[item.patch % mesh.domains.length]!
  const du = (domain.u[1] - domain.u[0]) * 1e-3, dv = (domain.v[1] - domain.v[0]) * 1e-3
  const p = f(item.u, item.v)
  const fu = unit(sub(f(item.u + du, item.v), f(item.u - du, item.v)))
  const fv = unit(sub(f(item.u, item.v + dv), f(item.u, item.v - dv)))
  const e1 = fu, e2 = unit(sub(fv, scale(fu, dot(fu, fv))))

  if (item.visual === 'geodesic' || item.visual === 'exp') {
    const dir = add(scale(e1, Math.cos(item.t)), scale(e2, Math.sin(item.t)))
    const forth = geodesic(f, domain, item.u, item.v, dir, .6)
    const back = geodesic(f, domain, item.u, item.v, scale(dir, -1), .6)
    line([...back.reverse(), ...forth.slice(1)])
    arrow(p, add(p, scale(dir, .2)), 'γ′')
  } else {
    const a = .22
    const corners = [
      add(add(p, scale(e1, a)), scale(e2, a)),
      add(add(p, scale(e1, -a)), scale(e2, a)),
      add(add(p, scale(e1, -a)), scale(e2, -a)),
      add(add(p, scale(e1, a)), scale(e2, -a)),
    ]
    line(corners, true)
    arrow(p, add(p, scale(e1, .24)), '∂u')
    arrow(p, add(p, scale(e2, .24)), '∂v')
  }
  context.restore()
}

function tick(now: number) {
  frame = 0
  if (disposed || paused || document.hidden) return
  if (now - last >= TARGET_FRAME_MS - 2) {
    last = now
    draw(now)
  }
  if (!reduced.matches) frame = requestAnimationFrame(tick)
}

function run() {
  if (!disposed && !frame && !paused && !document.hidden) {
    frame = requestAnimationFrame(tick)
  }
}

function halt() {
  cancelAnimationFrame(frame)
  frame = 0
}

function pickKnowledge(): Knowledge | undefined {
  if (!bag.length) {
    const id = current.value || ''
    const manifold = manifoldById(id), network = networkById(id)
    if (sketch) bag = sketch.facts.map(text => ({ text }))
    else if (network) bag = [...ML_FACTS, ...network.facts].map(text => ({ text }))
    else {
      const allowed = mesh?.curves.length ? CURVE_VISUALS : SURFACE_VISUALS
      bag = [...THEOREMS.filter(item => !item.visual || allowed.includes(item.visual)), ...(manifold?.facts || []).map(text => ({ text }))]
    }
    const fresh = bag.filter(item => !recent.includes(item.text))
    if (fresh.length >= 4) bag = fresh
    bag.sort(() => Math.random() - .5)
  }
  const item = bag.pop()
  if (item) { recent.push(item.text); if (recent.length > RECENT) recent.shift() }
  return item
}

function nextNote() {
  const knowledge = document.hidden || paused ? undefined : pickKnowledge()
  if (knowledge) {
    const key = ++noteKey
    activeNote.value = { key, text: knowledge.text, leaving: false }
    if (knowledge.visual && mesh && !reduced.matches) {
      const now = performance.now()
      if (drawing) drawing.fading = now
      const patch = Math.floor(Math.random() * Math.max(1, mesh.surface.length))
      const domain = mesh.domains[patch]
      const pick = (r?: [number, number]) => r ? r[0] + (r[1] - r[0]) * (.25 + Math.random() * .5) : 0
      drawing = {
        visual: knowledge.visual, patch, u: pick(domain?.u), v: pick(domain?.v),
        curve: Math.floor(Math.random() * Math.max(1, mesh.curves.length)),
        t: Math.random() * Math.PI * 2, born: now, fading: 0,
      }
    }
    later(() => {
      if (activeNote.value?.key === key) {
        activeNote.value.leaving = true
        if (drawing) drawing.fading = performance.now()
        later(() => { if (activeNote.value?.key === key) activeNote.value = null }, 2200)
      }
    }, NOTE_STAYS)
  }
  noteTimer = setTimeout(nextNote, reduced.matches ? 60_000 : NOTE_EVERY)
}

let disposeAppState: (() => void) | null = null
const resizer = typeof ResizeObserver !== 'undefined'
  ? new ResizeObserver(() => { resize(); if (!frame) draw(performance.now()) })
  : null
const themeWatch = typeof MutationObserver !== 'undefined'
  ? new MutationObserver(() => { readInk(); if (!frame) draw(performance.now()) })
  : null

function onVisibility() { syncPause() }
function onViewportResize() {
  const vv = window.visualViewport
  if (!vv) return
  if (vv.height > baseViewportHeight) baseViewportHeight = vv.height
  keyboardOpen = baseViewportHeight - vv.height > 120
  syncPause()
}

watch(() => props.shapes.join(','), () => {
  const usable = props.shapes.filter(id => id !== 'racks')
  if (!current.value || !usable.includes(current.value)) choose(nextManifold(usable, undefined))
  else if (!paused) scheduleSwitch()
})
watch(() => props.paused, () => syncPause())

onMounted(() => {
  readInk()
  start = performance.now()
  const usable = props.shapes.filter(id => id !== 'racks')
  choose(nextManifold(usable, undefined))
  resize()
  draw(performance.now())
  if (canvas.value) resizer?.observe(canvas.value)
  themeWatch?.observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme', 'data-style'] })
  document.addEventListener('visibilitychange', onVisibility)
  window.visualViewport?.addEventListener('resize', onViewportResize)
  disposeAppState = registerAppStateListener(active => { appActive = active; syncPause() })
  canvas.value?.addEventListener('contextrestored', () => { resetSprites(); draw(performance.now()); run() })
  syncPause()
  if (!paused) {
    run()
    noteTimer = setTimeout(nextNote, 2600)
  }
})

onBeforeUnmount(() => {
  disposed = true
  halt()
  clearTimeout(switchTimer)
  clearTimeout(noteTimer)
  for (const t of timers) clearTimeout(t)
  timers.clear()
  resizer?.disconnect()
  themeWatch?.disconnect()
  document.removeEventListener('visibilitychange', onVisibility)
  window.visualViewport?.removeEventListener('resize', onViewportResize)
  disposeAppState?.()
})
</script>

<template>
  <div class="manifold-doodle" aria-hidden="true">
    <canvas ref="canvas" class="manifold-canvas"></canvas>
    <p v-if="activeNote" :key="activeNote.key" class="manifold-note" :class="{ leaving: activeNote.leaving }">
      — {{ activeNote.text }}
    </p>
  </div>
</template>

<style scoped>
.manifold-doodle {
  position: fixed;
  inset: 0;
  z-index: var(--z-bg);
  pointer-events: none;
  overflow: hidden;
  user-select: none;
}

.manifold-canvas {
  display: block;
  width: 100%;
  height: 100%;
}

.manifold-note {
  position: fixed;
  left: 18px;
  right: 18px;
  bottom: calc(12px + var(--safe-bottom));
  margin: 0;
  color: var(--pencil);
  opacity: .34;
  font-size: 13px;
  line-height: 1.45;
  text-align: center;
  transition: opacity 2s ease;
  animation: note-in 1.6s ease both;
}

.manifold-note.leaving {
  opacity: 0;
}

@keyframes note-in {
  from { opacity: 0; transform: translateY(4px); }
  to { opacity: .34; transform: none; }
}
</style>
