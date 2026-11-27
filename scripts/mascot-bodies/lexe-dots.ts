// LexeBot: this file is new, not part of OpenMausBot.
//
// LexeBot's own bot figures, the Dots: ten soft glass shapes, each one closed outline in a 200 x 200 box, written with
// `M`, `C` and `Z` only like every catalog outline. `shine` is the one short reflex the glass carries, inside the outline.
import type { BodyDef } from "./builders.ts"

export interface DotDef extends BodyDef {
  shine: string
}

type Point = [number, number]

const fmt = (n: number): string => {
  const s = n.toFixed(3).replace(/0+$/, "").replace(/\.$/, "")
  return s === "-0" ? "0" : s
}
const at = ([x, y]: Point) => `${fmt(x)} ${fmt(y)}`
const line = (from: Point, to: Point) =>
  `C${at([from[0] + (to[0] - from[0]) / 3, from[1] + (to[1] - from[1]) / 3])} ${at([from[0] + ((to[0] - from[0]) * 2) / 3, from[1] + ((to[1] - from[1]) * 2) / 3])} ${at(to)}`

/** The egg every Dot grows from: a round body, a little wider towards the ground. */
function egg(top: number, half = 76, bottom = 184): string {
  const span = bottom - top
  return [
    `M100 ${fmt(top)}`,
    `C${fmt(100 + half * 0.62)} ${fmt(top)} ${fmt(100 + half)} ${fmt(top + span * 0.3)} ${fmt(100 + half)} ${fmt(top + span * 0.58)}`,
    `C${fmt(100 + half)} ${fmt(bottom - span * 0.14)} ${fmt(100 + half * 0.58)} ${fmt(bottom)} 100 ${fmt(bottom)}`,
    `C${fmt(100 - half * 0.58)} ${fmt(bottom)} ${fmt(100 - half)} ${fmt(bottom - span * 0.14)} ${fmt(100 - half)} ${fmt(top + span * 0.58)}`,
    `C${fmt(100 - half)} ${fmt(top + span * 0.3)} ${fmt(100 - half * 0.62)} ${fmt(top)} 100 ${fmt(top)}Z`,
  ].join("")
}

type Cubic = [Point, Point, Point, Point]
const cubicAt = ([a, b, c, d]: Cubic, t: number): Point => {
  const u = 1 - t
  return [
    u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0],
    u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1],
  ]
}
const cubicTangent = ([a, b, c, d]: Cubic, t: number): Point => {
  const u = 1 - t
  return [
    3 * u * u * (b[0] - a[0]) + 6 * u * t * (c[0] - b[0]) + 3 * t * t * (d[0] - c[0]),
    3 * u * u * (b[1] - a[1]) + 6 * u * t * (c[1] - b[1]) + 3 * t * t * (d[1] - c[1]),
  ]
}

/**
 * Locke: the egg with a curl growing out of its crown. The curl is a tapering ribbon around a centre line, and the
 * outline runs up its left edge, round its tip and down its right edge before it goes round the body, so the figure
 * stays one closed outline.
 */
function locke(): string {
  const top = 48
  const centre: Cubic[] = [
    [[101, 49], [100, 39], [119, 38], [119, 26]],
    [[119, 26], [119, 11], [98, 9], [95, 22]],
  ]
  const steps = 18
  const left: Point[] = []
  const right: Point[] = []
  let tip: Point = [0, 0]
  let tipDirection: Point = [0, 0]
  centre.forEach((segment, index) => {
    for (let i = index === 0 ? 0 : 1; i <= steps; i++) {
      const t = i / steps
      const along = (index + t) / centre.length
      const [x, y] = cubicAt(segment, t)
      const [dx, dy] = cubicTangent(segment, t)
      const length = Math.hypot(dx, dy) || 1
      const half = (19 - 5 * along) / 2
      // In screen coordinates, with y pointing down, (dy, -dx) is the left of the direction of travel.
      left.push([x + (dy / length) * half, y - (dx / length) * half])
      right.push([x - (dy / length) * half, y + (dx / length) * half])
      tip = [x, y]
      tipDirection = [dx / length, dy / length]
    }
  })
  const cap: Point[] = []
  const halfTip = 7
  for (let i = 1; i < 8; i++) {
    const angle = (Math.PI * i) / 8
    // From the left edge, forward round the tip, to the right edge.
    cap.push([
      tip[0] + (tipDirection[1] * Math.cos(angle) + tipDirection[0] * Math.sin(angle)) * halfTip,
      tip[1] + (-tipDirection[0] * Math.cos(angle) + tipDirection[1] * Math.sin(angle)) * halfTip,
    ])
  }
  const round = [...left, ...cap, ...right.reverse()]
  const parts = [`M${at(round[0])}`]
  for (let i = 1; i < round.length; i++) parts.push(line(round[i - 1], round[i]))
  const body = egg(top).replace(/^M100 [\d.]+/, "").replace(/Z$/, "")
  parts.push(body, line([100, top], round[0]), "Z")
  return parts.join("")
}

const KATZE = [
  "M100 54C110 54 119 56 127 59",
  line([127, 59], [150, 30]),
  "C154 25 163 27 164 34C165 52 168 76 171 98C174 108 176 118 176 129C176 162 144 184 100 184C56 184 24 162 24 129C24 118 26 108 29 98C32 76 35 52 36 34C37 27 46 25 50 30",
  line([50, 30], [73, 59]),
  "C81 56 90 54 100 54Z",
].join("")

const box: [number, number, number, number] = [0, 0, 200, 200]

/** The ids are the catalog's own, so a bot saved with one keeps a body; the names are what a person reads. */
export const DOT_DEFS: DotDef[] = [
  { id: "cursor", name: "Dot", d: egg(34), shine: "M48 100C48 76 60 60 80 50", viewBox: box },
  { id: "blob", name: "Bohne", d: "M74 28C116 16 164 44 172 94C180 142 152 182 104 184C58 186 26 160 28 120C29 98 48 88 52 68C55 52 56 34 74 28Z", shine: "M68 86C68 66 76 52 92 44", viewBox: box },
  { id: "circle", name: "Locke", d: locke(), shine: "M48 110C50 90 60 76 78 68", viewBox: box },
  { id: "squircle", name: "Bär", d: "M100 50C112 50 122 52 131 56C132 44 142 36 152 36C166 36 176 47 176 60C176 70 171 79 163 84C171 96 176 112 176 128C176 162 144 184 100 184C56 184 24 162 24 128C24 112 29 96 37 84C29 79 24 70 24 60C24 47 34 36 48 36C58 36 68 44 69 56C78 52 88 50 100 50Z", shine: "M48 116C50 98 58 86 72 78", viewBox: box },
  { id: "capsule", name: "Katze", d: KATZE, shine: "M46 120C48 102 56 90 70 82", viewBox: box },
  { id: "drop", name: "Tropfen", d: "M100 184C52 184 22 158 22 120C22 88 48 72 72 54C84 45 92 34 90 20C112 26 126 40 130 56C154 70 178 90 178 120C178 158 148 184 100 184Z", shine: "M42 118C44 100 54 86 68 78", viewBox: box },
  { id: "shield", name: "Keim", d: "M100 66C102 42 122 22 150 24C149 44 138 58 122 64C150 70 176 98 176 132C176 164 144 184 100 184C56 184 24 164 24 132C24 98 50 70 78 64C62 58 51 44 50 24C78 22 98 42 100 66Z", shine: "M46 126C48 108 58 94 72 86", viewBox: box },
  { id: "hexagon", name: "Kobold", d: "M100 50C108 50 116 51 123 54C130 42 141 30 154 20C163 35 164 54 156 72C168 86 176 106 176 128C176 162 144 184 100 184C56 184 24 162 24 128C24 106 32 86 44 72C36 54 37 35 46 20C59 30 70 42 77 54C84 51 92 50 100 50Z", shine: "M46 120C48 102 56 90 70 82", viewBox: box },
  { id: "diamond", name: "Wolke", d: "M100 184C50 184 22 164 22 132C22 112 32 98 48 92C46 66 66 46 92 48C104 30 136 30 148 52C170 52 184 72 178 94C186 104 180 120 178 132C178 164 150 184 100 184Z", shine: "M40 126C40 112 46 102 56 96", viewBox: box },
  { id: "star", name: "Flamme", d: "M100 184C54 184 26 160 26 124C26 96 42 76 64 66C58 46 64 26 84 12C84 30 92 42 102 48C104 32 116 20 136 18C130 32 132 46 140 58C160 70 174 96 174 124C174 160 146 184 100 184Z", shine: "M44 124C46 106 54 92 66 84", viewBox: box },
]
