import { useRef, useEffect, useState } from "react"

type Line = { id: number; text: string; className: string; bar?: string }
type FsNode = { name: string; content?: string; children?: FsNode[] } // folders have children
type Kind = "weak" | "old" | "locked" | "mail" | "web" | "telnet" | "app" | "dns"
type Method = "crack" | "exploit" | "login" | "phish" | "inject" | "sniff" | "overflow" | "spoof"
type Trait = "firewall" | "honeypot" | "admin"
type Host = { full: Kind[]; trait?: Trait; looted?: boolean; takenAt?: number; ip: string; layers: Kind[]; password: string; code: string; owned: boolean; disk: FsNode; parent?: string }
type TaskType = "steal" | "plant" | "wipe" | "decode" | "exfil" | "control"
type Task = { type: TaskType; ip: string; goal: number; time: number; code: string; revealed?: boolean } // time 0 = untimed
type Game = { cash: number; zerodays: number; auto: boolean; rootkit: boolean; hosts: Host[]; local: FsNode; installed: string[]; at: Host | null; path: string[]; level: number; score: number; trace: number; task: Task | null; ticks: number; running: boolean; over: boolean; warned?: boolean }
type Command = { name: string; description: string; needs?: string; run: (args: string[]) => unknown } // false = failed

const SPAWN_EVERY = 30 // seconds
const EASY_LEVELS = 3 // no timer, no spawns, the right tool always works
const MAX_UNOWNED = 3
const shop = { zeroday: 150, scrub: 100, auto: 300, rootkit: 400 }
const shopInfo = { zeroday: "one use: breaks any layer silently", scrub: "trace -40 now", auto: "unlocks auto <ip>", rootkit: "admins can't reclaim machines" }

const packages = [
  { name: "portscan", description: "unlocks scan", time: 2000, requires: [] as string[] },
  { name: "bruteforce", description: "unlocks crack", time: 3000, requires: ["portscan"] },
  { name: "exploit", description: "unlocks exploit", time: 3000, requires: ["portscan"] },
  { name: "phish", description: "unlocks phish", time: 3000, requires: ["portscan"] },
  { name: "inject", description: "unlocks inject", time: 3000, requires: ["exploit"] },
  { name: "sniff", description: "unlocks sniff", time: 3000, requires: ["portscan"] },
  { name: "overflow", description: "unlocks overflow", time: 3000, requires: ["exploit"] },
  { name: "spoof", description: "unlocks spoof", time: 3000, requires: ["sniff"] },
  { name: "ghost", description: "halves trace", time: 3000, requires: ["bruteforce"] },
  { name: "fast-pkg", description: "install 3x faster", time: 2000, requires: [] as string[] },
]
const kinds: Kind[] = ["weak", "old", "locked", "mail", "web", "telnet", "app", "dns"]
const ports: Record<Kind, string> = { weak: "22 (weak password)", old: "21 (outdated ftp)", locked: "443 (password only)", mail: "25 (mail server)", web: "80 (web form)", telnet: "23 (plain telnet)", app: "8080 (buggy app)", dns: "53 (dns)" }
// which port each method beats, how loud it is, how long it takes
const methods: Record<Method, { beats: Kind; noise: number; time: number }> = {
  crack: { beats: "weak", noise: 25, time: 4000 },
  exploit: { beats: "old", noise: 15, time: 1500 },
  login: { beats: "locked", noise: 5, time: 0 },
  phish: { beats: "mail", noise: 8, time: 5000 },
  inject: { beats: "web", noise: 18, time: 2000 },
  sniff: { beats: "telnet", noise: 4, time: 6000 },
  overflow: { beats: "app", noise: 22, time: 2500 },
  spoof: { beats: "dns", noise: 12, time: 3000 },
}
const methodFor = (kind: Kind) => (Object.keys(methods) as Method[]).find(k => methods[k].beats === kind)!

const sleep = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms))
const file = (name: string, content: string): FsNode => ({ name, content })
const folder = (name: string, ...children: FsNode[]): FsNode => ({ name, children })
// (re)places a file or folder, so a reused machine starts clean
const put = (dir: FsNode, node: FsNode) => { dir.children = [...dir.children!.filter(c => c.name !== node.name), node] }
let lineId = 0

function randKey(length: number) {
  const allowed = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"
  let key = ""
  for (let i = 0; i < length; i++) key += allowed[Math.floor(Math.random() * allowed.length)]
  return key
}

function makeHost(n: number, parent?: string): Host {
  const code = `CODE-${randKey(4)}`
  // deeper machines stack more defences (up to 3), broken in order
  const layers = Array.from({ length: Math.min(3, 1 + Math.floor((n - 1) / 5)) }, (_, i) => kinds[(n - 1 + i * 3) % kinds.length])
  const trait = n < 7 ? undefined : (["firewall", "honeypot", "admin", undefined] as const)[(n - 7) % 4]
  return {
    layers, full: [...layers], trait,
    ip: `10.0.${n}.${2 + Math.floor(Math.random() * 250)}`,
    code, password: randKey(6), owned: false, parent,
    disk: folder("root", folder("data", file("code.txt", code))),
  }
}

// a machine infects a new one and keeps a record of it in links.txt
function reproduce(s: Game, from: Host) {
  const next = makeHost(s.hosts.length + 1, from.ip)
  s.hosts.push(next)
  const hint = next.layers.includes("locked") ? ` (admin password: ${next.password})` : ""
  const line = `linked machine: ${next.ip}${hint}`
  const links = from.disk.children!.find(c => c.name === "links.txt")
  if (links) links.content += `\n${line}`
  else from.disk.children!.push(file("links.txt", line))
  return next
}

function makeTask(s: Game): Task {
  const types: TaskType[] = ["steal", "plant", "wipe", "decode", "exfil", "control"]
  const type = types[(s.level - 1) % types.length]
  // the first unowned machine is always reachable: everything before it is owned
  const target = s.hosts.find(h => !h.owned) ?? reproduce(s, s.hosts.at(-1)!)
  const goal = s.hosts.filter(h => h.owned).length + 2
  const code = type === "steal" ? target.code : `CODE-${randKey(4)}`
  if (type === "steal") put(target.disk, folder("data", file("code.txt", code)))
  if (type === "plant") target.disk.children = target.disk.children!.filter(c => c.name !== "virus.txt")
  if (type === "wipe") put(target.disk, folder("logs", file("access.log", "intruder detected from your address")))
  if (type === "decode") put(target.disk, file("secret.txt", [...code].reverse().join("")))
  if (type === "exfil") put(target.disk, file("plans.txt", `secret plans. ${code}`))
  const time = s.level <= EASY_LEVELS ? 0 : type === "control" ? 300 : 240
  return { type, ip: target.ip, goal, time, code }
}

const describe = (t: Task) => ({
  steal: `Steal the code in data/code.txt on ${t.ip}, then submit it.`,
  plant: `Plant virus.txt on ${t.ip} to get a code.`,
  wipe: `Delete logs/access.log on ${t.ip} to get a code.`,
  decode: `Decode secret.txt on ${t.ip} and submit the result.`,
  exfil: `Download plans.txt from ${t.ip} and read it at home.`,
  control: `Control ${t.goal} machines at once to get a code.`,
})[t.type]

function newGame(): Game {
  return {
    hosts: [makeHost(1)], local: folder("root", file("notes.txt", "Get a task, then follow the next step under it. Type hint any time.")),
    installed: ["portscan"], at: null, path: [], level: 1, score: 0, trace: 0, ticks: 0, running: false, over: false,
    task: null, cash: 0, zerodays: 0, auto: false, rootkit: false,
  }
}

function treeLines(node: FsNode, depth = 0): string[] {
  return (node.children ?? []).flatMap(c => ["  ".repeat(depth) + c.name + (c.children ? "/" : ""), ...treeLines(c, depth + 1)])
}

export default function App() {
  const [lines, setLines] = useState<Line[]>([])
  const [enableInput, setEnableInput] = useState(false)
  const [, setTick] = useState(0)
  const game = useRef<Game>(null as unknown as Game) // a ref is always up to date, even mid && chain
  game.current ??= newGame()
  const terminalRef = useRef<HTMLDivElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const hasStarted = useRef(false)
  const g = game.current
  const refresh = () => setTick(t => t + 1)

  // ---------- output ----------
  // lines are updated by id, so messages from the game loop never corrupt typing
  function say(text: string, className = "text-green-500") {
    const id = ++lineId
    setLines(prev => [...prev, { id, text, className }])
    return id
  }
  const patch = (id: number, change: Partial<Line>) =>
    setLines(prev => prev.map(l => (l.id === id ? { ...l, ...change } : l)))
  async function typewriter(content: string, style?: string) {
    const id = say("", style)
    for (let i = 1; i <= content.length; i++) {
      patch(id, { text: content.slice(0, i) })
      await sleep(10)
    }
    return id
  }
  async function progressBar(id: number, time: number) {
    for (let i = 0; i <= 20; i++) {
      const filled = Math.round(i / 2)
      patch(id, { bar: `[${"##".repeat(filled)}${"--".repeat(10 - filled)}] ${i * 5}%` })
      await sleep(time / 20)
    }
  }
  const fail = async (text: string) => { await typewriter(text, "text-red-500"); return false }
  async function print(list: string[]) {
    for (const line of list) await typewriter(line)
  }

  // ---------- game loop ----------
  function addTrace(amount: number) {
    const s = game.current
    s.trace = Math.max(0, s.trace + (amount > 0 && s.installed.includes("ghost") ? amount / 2 : amount))
    if (amount > 0 && s.trace >= 70 && !s.warned) say("WARNING: trace over 70%. Type exit to cool down, or buy scrub.", "text-red-500 font-bold")
    s.warned = s.trace >= 70
    if (s.trace >= 100 && !s.over) {
      s.over = true
      say(`TRACED. Game over. Score: ${s.score}. Type continue (keeps level, halves score) or restart.`, "text-red-500 font-bold")
    }
    return s.over
  }

  // doing the objective reveals the code; submitting it finishes the task
  function checkTask() {
    const s = game.current
    const t = s.task
    if (!t || t.revealed) return
    const h = s.hosts.find(x => x.ip === t.ip)!
    const has = (dir: FsNode | undefined, name: string) => !!dir?.children?.some(c => c.name === name)
    const done = t.type === "plant" ? has(h.disk, "virus.txt")
      : t.type === "wipe" ? h.owned && !has(h.disk.children!.find(c => c.name === "logs"), "access.log")
        : t.type === "control" && s.hosts.filter(x => x.owned).length >= t.goal
    if (done) {
      t.revealed = true
      say(`Objective done. Confirmation code: ${t.code}. Type submit ${t.code}`, "text-yellow-500 font-bold")
    }
  }

  function completeTask() {
    const s = game.current
    s.score += s.level * 100 + (s.task?.time ?? 0) // time left is a bonus
    s.level += 1
    s.trace = Math.max(0, s.trace - 40)
    s.task = null
    s.at = null
    s.path = []
    say(`Task complete, disconnected. Score: ${s.score}`, "text-green-500 font-bold")
  }

  // the next command to type, for the hint command and the early levels
  function nextStep(): string {
    const s = game.current
    const t = s.task
    if (!t) return "click + Get Task"
    if (t.revealed) return `submit ${t.code}`
    const target = t.type === "control" ? s.hosts.find(h => !h.owned) : s.hosts.find(h => h.ip === t.ip)!
    if (!target) {
      const leaf = s.hosts.find(h => !s.hosts.some(x => x.parent === h.ip))
      return `connect ${leaf?.ip} (finds a new machine)`
    }
    if (t.type === "exfil" && s.local.children!.some(c => c.name === "plans.txt" && c.content?.includes(t.code)))
      return s.at ? "exit" : s.path.length ? "cd" : "read plans.txt, then submit the code inside"
    if (!target.owned) {
      const h = firewallFor(target) ?? target
      const method = methodFor(h.layers[0])
      if (method === "login") return `login ${h.ip} <password> (it's in links.txt on ${h.parent})`
      let need: string = method === "crack" ? "bruteforce" : method
      if (!s.installed.includes(need)) {
        let missing: string | undefined
        while ((missing = packages.find(p => p.name === need)!.requires.find(r => !s.installed.includes(r)))) need = missing
        return `pkg install ${need}`
      }
      return `${method} ${h.ip}`
    }
    if (t.type === "control") return "scan"
    if (s.at !== target) return `connect ${target.ip}`
    const dir = t.type === "steal" ? "data" : t.type === "wipe" ? "logs" : ""
    if (s.path.length && s.path[0] !== dir) return "cd"
    if (dir && !s.path.length) return `cd ${dir}`
    return {
      steal: "read code.txt, then submit what it says",
      plant: "write virus.txt hi",
      wipe: "rm access.log",
      decode: "read secret.txt (it's backwards), then submit it the right way round",
      exfil: "download plans.txt",
      control: "scan",
    }[t.type]
  }

  // runs once per second
  function tick() {
    const s = game.current
    if (!s.running || s.over) return
    s.ticks += 1
    const timed = !!s.task && s.task.time > 0
    if (timed) s.task!.time -= 1
    const easy = s.level <= EASY_LEVELS
    if (addTrace(s.at && s.task ? (easy ? 0 : 0.2) : -1)) return refresh() // hot while connected, cools at home
    if (!easy && s.ticks % SPAWN_EVERY === 0 && s.hosts.filter(h => !h.owned).length < MAX_UNOWNED) {
      const from = s.hosts[Math.floor(Math.random() * s.hosts.length)]
      const next = reproduce(s, from)
      say(`[network] ${from.ip} replicated -> ${next.ip}`, "text-yellow-500")
    }
    if (s.ticks % 30 === 0 && !s.rootkit && s.task?.type !== "control") {
      const lost = s.hosts.find(h => h.trait === "admin" && h.owned && h !== s.at && h.ip !== s.task?.ip && s.ticks - h.takenAt! >= 90)
      if (lost) {
        lost.owned = false
        lost.layers = [...lost.full]
        say(`[admin] ${lost.ip} reclaimed its machine (rootkit in the shop stops this)`, "text-red-500")
      }
    }
    if (timed && s.task!.time <= 0 && !addTrace(25)) {
      s.task = null
      say("Task failed, trace up.", "text-red-500")
    }
    refresh()
  }
  const tickRef = useRef(tick)
  tickRef.current = tick
  useEffect(() => {
    const timer = setInterval(() => tickRef.current(), 1000)
    return () => clearInterval(timer)
  }, [])

  function getTask() {
    const s = game.current
    s.task = makeTask(s)
    say(`New task: ${describe(s.task)}`, "text-green-500 font-bold")
    checkTask()
    refresh()
    inputRef.current?.focus()
  }

  // ---------- files ----------
  // falls back to the top folder if the current one was replaced
  const here = () => game.current.path.reduce((d, n) => d.children!.find(c => c.name === n) ?? d, game.current.at?.disk ?? game.current.local)

  function cd([target]: string[]) {
    const s = game.current
    if (!target) s.path = []
    else if (target === "..") s.path = s.path.slice(0, -1)
    else if (here().children!.some(c => c.name === target && c.children)) s.path = [...s.path, target]
    else return fail(`No such folder: ${target}`)
  }
  function read([target]: string[]) {
    const found = here().children!.find(c => c.name === target && !c.children)
    return found ? typewriter(found.content ?? "") : fail("Usage: read <file>")
  }
  function create(node: FsNode) {
    if (!node.name || node.name.includes("/") || node.name.startsWith(".")) return fail("Invalid name.")
    if (here().children!.some(c => c.name === node.name)) return fail("Already exists.")
    here().children!.push(node)
    return typewriter(`Created ${node.name} on ${game.current.at?.ip ?? "your machine"}`)
  }
  function rm([target]: string[]) {
    const dir = here()
    if (!dir.children!.some(c => c.name === target && !c.children)) return fail("Usage: rm <file>")
    dir.children = dir.children!.filter(c => c.name !== target)
    return typewriter(`Deleted ${target}`)
  }
  function download([target]: string[]) {
    const s = game.current
    if (!s.at) return fail("Connect to a machine first.")
    const found = here().children!.find(c => c.name === target && !c.children)
    if (!found) return fail("Usage: download <file>")
    put(s.local, { ...found })
    return typewriter(`Saved ${target} to your machine. Type exit to go home.`)
  }

  // ---------- packages ----------
  async function pkg([action, name]: string[]) {
    const s = game.current
    if (action === "list") return print(packages.map(p => `${p.name} - ${p.description}`))
    const p = packages.find(x => x.name === name)
    if (action !== "install" || !p) return fail("Usage: pkg list | pkg install <name>")
    if (s.installed.includes(p.name)) return typewriter(`${p.name} is already installed.`)
    const missing = p.requires.filter(r => !s.installed.includes(r))
    if (missing.length) return fail(`Missing dependency: ${missing.join(", ")}`)
    const id = await typewriter(`Downloading ${p.name} `)
    await progressBar(id, s.installed.includes("fast-pkg") ? p.time / 3 : p.time)
    s.installed.push(p.name)
  }

  // ---------- hacking ----------
  const firewallFor = (h: Host) => h.trait === "firewall" ? undefined
    : game.current.hosts.find(x => x.trait === "firewall" && !x.owned && x !== h && h.parent && x.parent === h.parent)

  function peel(h: Host) {
    const s = game.current
    h.layers.shift()
    if (h.layers.length) return typewriter(`Layer broken. Next layer: port ${ports[h.layers[0]]}`)
    h.owned = true
    h.takenAt = s.ticks
    if (h.trait === "honeypot") {
      addTrace(35)
      return typewriter(`It was a honeypot! Trace up, nothing to loot.`, "text-red-500")
    }
    const loot = h.looted ? 0 : Number(h.ip.split(".")[2]) * 50
    h.looted = true
    s.cash += loot
    return typewriter(`Access granted to ${h.ip}. Looted $${loot}.`)
  }

  async function breakIn(method: Method | "zeroday", ip: string, extra?: string) {
    const s = game.current
    const h = s.hosts.find(x => x.ip === ip)
    if (!h) return fail(`Usage: ${method} <ip>`)
    if (h.owned) return typewriter(`You already own ${ip}.`)
    const wall = firewallFor(h)
    if (wall) return fail(`Blocked by the firewall at ${wall.ip}. Break it first.`)
    if (method === "zeroday") {
      if (!s.zerodays) return fail("No zero-days. Type shop.")
      s.zerodays -= 1
      return peel(h)
    }
    const m = methods[method]
    const match = h.layers[0] === m.beats
    if (method === "login" && (!match || extra !== h.password)) {
      addTrace(m.noise)
      return fail("Login failed.")
    }
    const easy = s.level <= EASY_LEVELS
    if (easy && !match) return fail(`Wrong tool for port ${ports[h.layers[0]]}. Type hint.`)
    // quiet: three times slower, half the noise
    const quiet = extra === "quiet"
    const odds = method === "login" || (match && easy) ? 1 : match ? 0.9 : 0.25
    if (m.time) await progressBar(await typewriter(`Running ${method} on ${ip} (${odds * 100}% chance) `), quiet ? m.time * 3 : m.time)
    if (s.over || addTrace(m.noise * (quiet ? 0.5 : 1) * (easy ? 0.5 : 0.7))) return false
    if (Math.random() > odds) return fail("Attack failed.")
    return peel(h)
  }

  async function probe([ip]: string[]) {
    const h = game.current.hosts.find(x => x.ip === ip)
    if (!h) return fail("Usage: probe <ip>")
    if (addTrace(3)) return false
    return typewriter(h.trait ? `${ip} is a ${h.trait}.` : `${ip} is an ordinary machine.`)
  }

  function buy([item]: string[]) {
    const s = game.current
    const name = item as keyof typeof shop
    if (!Object.hasOwn(shop, name)) return fail("Usage: buy <item>. Type shop.")
    if ((name === "auto" && s.auto) || (name === "rootkit" && s.rootkit)) return fail("Already owned.")
    if (s.cash < shop[name]) return fail("Not enough cash.")
    s.cash -= shop[name]
    if (name === "zeroday") s.zerodays += 1
    else if (name === "scrub") addTrace(-40)
    else s[name] = true
    return typewriter(`Bought ${name}.`)
  }

  async function auto([ip]: string[]) {
    const s = game.current
    if (!s.auto) return fail("Buy auto first. Type shop.")
    const h = s.hosts.find(x => x.ip === ip)
    if (!h) return fail("Usage: auto <ip>")
    while (!h.owned) {
      const method = methodFor(h.layers[0])
      if (method === "login") return fail("Password layer: use login.")
      if (!available().some(c => c.name === method)) return fail(`Install the package for ${method} first.`)
      if ((await breakIn(method, ip)) === false) return false
    }
  }

  async function connect([ip]: string[]) {
    const s = game.current
    const h = s.hosts.find(x => x.ip === ip)
    if (!h?.owned) return fail("Access denied. Break in first.")
    s.at = h
    s.path = []
    await typewriter(`Connected to ${ip}`)
    if (!s.hosts.some(x => x.parent === h.ip)) {
      reproduce(s, h)
      await typewriter("New file found: links.txt")
    }
  }

  function submit([code]: string[]) {
    const t = game.current.task
    if (!t) return fail("No active task. Click + Get Task first.")
    if (code !== t.code) return fail(`Wrong code. ${describe(t)}`)
    completeTask()
  }

  function resume() {
    const s = game.current
    if (!s.over) return fail("You haven't been traced.")
    Object.assign(s, { over: false, trace: 0, task: null, at: null, path: [], score: Math.floor(s.score / 2) })
    return typewriter("Back online. Click + Get Task.")
  }

  // ---------- commands ----------
  const all: Command[] = [
    { name: "help", description: "list commands", run: () => print(available().map(c => `${c.name} - ${c.description}`)) },
    { name: "hint", description: "show the next step", run: () => typewriter(`Next: ${nextStep()}`) },
    { name: "ls", description: "list folder", run: () => print(here().children!.map(c => c.name + (c.children ? "/" : ""))) },
    { name: "cd", description: "<folder> | ..", run: cd },
    { name: "read", description: "<file>", run: read },
    { name: "tree", description: "show all files", run: () => print(treeLines(here())) },
    { name: "write", description: "<file> <text>", run: ([name, ...words]) => create(file(name, words.join(" "))) },
    { name: "mkdir", description: "<folder>", run: ([name]) => create(folder(name)) },
    { name: "rm", description: "<file>", run: rm },
    { name: "download", description: "<file> (copy to home)", run: download },
    { name: "pkg", description: "list | install <name>", run: pkg },
    {
      name: "scan", description: "[ip] (all, or one network)", needs: "portscan", run: ([ip]) => {
        const { hosts } = game.current
        if (ip && !hosts.some(h => h.ip === ip)) return fail(`Unknown machine: ${ip}`)
        const shown = ip ? hosts.filter(h => h.ip === ip || h.parent === ip) : hosts
        return print(shown.map(h => `${h.ip}${h.trait === "firewall" ? " [firewall]" : ""}  ${h.owned ? "[owned]" : h.layers.map(k => `port ${ports[k]}`).join(" > ")}${h.parent ? `  from ${h.parent}` : ""}`))
      }
    },
    { name: "crack", description: "<ip> (weak, loud)", needs: "bruteforce", run: ([ip, mode]) => breakIn("crack", ip, mode) },
    { name: "exploit", description: "<ip> (old services)", needs: "exploit", run: ([ip, mode]) => breakIn("exploit", ip, mode) },
    { name: "phish", description: "<ip> (mail, slow and quiet)", needs: "phish", run: ([ip, mode]) => breakIn("phish", ip, mode) },
    { name: "inject", description: "<ip> (web forms)", needs: "inject", run: ([ip, mode]) => breakIn("inject", ip, mode) },
    { name: "sniff", description: "<ip> (telnet, very slow, silent)", needs: "sniff", run: ([ip, mode]) => breakIn("sniff", ip, mode) },
    { name: "overflow", description: "<ip> (apps, loud)", needs: "overflow", run: ([ip, mode]) => breakIn("overflow", ip, mode) },
    { name: "spoof", description: "<ip> (dns)", needs: "spoof", run: ([ip, mode]) => breakIn("spoof", ip, mode) },
    { name: "login", description: "<ip> <password>", run: ([ip, pw]) => breakIn("login", ip, pw) },
    { name: "probe", description: "<ip> (reveal traps)", needs: "portscan", run: probe },
    { name: "shop", description: "list items", run: () => print([...Object.entries(shop).map(([k, v]) => `${k} $${v} - ${shopInfo[k as keyof typeof shop]}`), "Add quiet after an attack: slower, half the noise."]) },
    { name: "buy", description: "<item>", run: buy },
    { name: "zeroday", description: "<ip>", run: ([ip]) => breakIn("zeroday", ip) },
    { name: "auto", description: "<ip>", run: auto },
    { name: "connect", description: "<ip>", run: connect },
    { name: "exit", description: "go home", run: () => { game.current.at = null; game.current.path = [] } },
    { name: "submit", description: "<code>", run: submit },
    { name: "clear", description: "clear screen", run: () => setLines([]) },
    { name: "continue", description: "after being traced", run: resume },
    { name: "restart", description: "new game", run: () => start() },
  ]
  const available = () => all.filter(c => !c.needs || game.current.installed.includes(c.needs))

  async function handleCommand(input: string) {
    setEnableInput(false)
    await typewriter(`${game.current.at?.ip ?? "local"}:/${game.current.path.join("/")}> ${input}`)
    for (const part of input.split("&&")) {
      const [name, ...args] = part.trim().split(/\s+/)
      if (!name) continue
      const command = available().find(c => c.name === name.toLowerCase())
      let ok: unknown
      if (game.current.over && !["continue", "restart", "help", "clear"].includes(name.toLowerCase())) ok = await fail("Game over. Type continue or restart.")
      else ok = command ? await command.run(args) : await fail(`Unknown command: ${name}. Type help.`)
      if (!game.current.over) checkTask()
      refresh()
      if (ok === false) break // like a real shell: stop at the first failure
    }
    const s = game.current
    if (s.task && !s.over && s.level <= EASY_LEVELS) say(`next: ${nextStep()}`, "text-yellow-500")
    setEnableInput(true)
  }

  // ---------- intro ----------
  async function start() {
    game.current = newGame()
    refresh()
    setEnableInput(false)
    setLines([])
    await progressBar(await typewriter("Establishing connection... "), 2000)
    await typewriter("Connection established. Click + Get Task: the task box shows your next step.")
    game.current.running = true // the clock starts after the intro
    setEnableInput(true)
  }

  useEffect(() => {
    if (hasStarted.current) return
    hasStarted.current = true
    start()
  }, [])
  useEffect(() => {
    const el = terminalRef.current
    if (el) el.scrollTop = el.scrollHeight
  }, [lines])
  useEffect(() => {
    if (enableInput) inputRef.current?.focus()
  }, [enableInput])

  const box = "border border-green-900 p-4"
  const scroll = "flex-1 min-h-0 overflow-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"

  return (
    <div className="w-screen h-screen bg-black flex p-4 gap-4 font-mono! text-green-500 text-lg">
      <div className="flex flex-col gap-4 w-[65%] min-h-0">
        <div ref={terminalRef} className={`${box} ${scroll}`}>
          {lines.map(l => (
            <div key={l.id} className={`${l.className} whitespace-pre-wrap`}>{l.text}{l.bar && ` ${l.bar}`}</div>
          ))}
        </div>
        <input
          ref={inputRef}
          disabled={!enableInput}
          placeholder={enableInput ? "Enter your command... chain with &&" : ""}
          className="border border-green-900 p-2 focus:outline-hidden focus:border-green-500 disabled:border-black"
          onKeyDown={e => {
            if (e.key !== "Enter") return
            const value = e.currentTarget.value.trim()
            if (!value) return
            e.currentTarget.value = ""
            handleCommand(value)
          }}
        />
      </div>
      <div className="flex-1 min-h-0 flex flex-col gap-4">
        <div className={box}>
          <div className="font-bold text-center">TASK {g.level}</div>
          {g.task ? (
            <>
              <div>{describe(g.task)}</div>
              <div>{g.task.time ? `time: ${g.task.time}s` : "no time limit"}</div>
              {g.level <= 6 && <div className="text-yellow-500">next: {nextStep()}</div>}
            </>
          ) : (
            <button className="w-full border border-green-700 p-1 cursor-pointer hover:bg-green-950 disabled:opacity-40" disabled={!g.running || g.over} onClick={getTask}>+ Get Task</button>
          )}
          <div>score: {g.score} | cash: ${g.cash} | zero-days: {g.zerodays}</div>
          <div>trace: {Math.round(g.trace)}% | machines: {g.hosts.filter(h => h.owned).length}/{g.hosts.length}</div>
        </div>
        <div className={`${box} ${scroll}`}>
          <div className="font-bold text-center">COMMANDS</div>
          {available().map(c => <div key={c.name}><b>{c.name}</b> {c.description}</div>)}
        </div>
        <div className={`${box} ${scroll}`}>
          <div className="font-bold text-center">PACKAGES</div>
          {packages.map(p => (
            <div key={p.name}>
              <b>{p.name}</b> [{g.installed.includes(p.name) ? "installed" : p.requires.every(r => g.installed.includes(r)) ? "available" : `needs ${p.requires.join(", ")}`}]
            </div>
          ))}
        </div>
      </div>
    </div>
  )
}