/**
 * Short spoken acknowledgements, so Jarvis answers the moment you call him:
 *   "Jarvis" / 👏👏          → "Yes, Sir?"  "At your service, Sir."  "Good morning, Sir."
 *   "Jarvis, what's the weather" → "Checking the weather, Sir." (while the real answer is prepared)
 */
const pick = <T,>(a: T[]): T => a[Math.floor(Math.random() * a.length)]

function greeting(title: string, hour: number): string {
  if (hour >= 5 && hour < 12) return `Good morning, ${title}.`
  if (hour >= 12 && hour < 17) return `Good afternoon, ${title}.`
  if (hour >= 17 && hour < 22) return `Good evening, ${title}.`
  return `Working late, ${title}?`
}

let lastWake = 0

/** When you only call him (name or double clap). */
export function wakeReply(title: string, hour: number, clap = false): string {
  const first = Date.now() - lastWake > 30 * 60 * 1000 // first call in half an hour → greet
  lastWake = Date.now()
  if (first) return `${greeting(title, hour)} How can I help?`
  return pick(clap
    ? [`Yes, ${title}?`, `You rang, ${title}?`, `I'm here, ${title}.`, `At your service, ${title}.`]
    : [`Yes, ${title}?`, `At your service, ${title}.`, `I'm listening, ${title}.`, `How can I help, ${title}?`, `Go ahead, ${title}.`])
}

const RULES: [RegExp, string[]][] = [
  [/\b(weather|temperature|rain|forecast|hot|cold)\b/i, ['Checking the weather, {t}.', 'One moment, {t}, looking at the forecast.']],
  [/\b(time|date|day is it|what day)\b/i, ['Of course, {t}.', 'Certainly, {t}.']],
  [/\b(remind|reminder)\b/i, ['Setting that up, {t}.', 'Noted, {t}.']],
  [/\b(task|to-?do|add .* list)\b/i, ['On it, {t}.', 'Right away, {t}.']],
  [/\b(note|write down|jot)\b/i, ['Taking a note, {t}.', 'Noted, {t}.']],
  [/\b(calendar|meeting|schedule|appointment|plan my day|briefing|today look)\b/i, ['Let me check your schedule, {t}.', 'Pulling up your day, {t}.']],
  [/\b(email|mail|inbox|message)\b/i, ['Checking your inbox, {t}.', 'One moment, {t}.']],
  [/\b(search|look up|find out|who is|what is|news|latest)\b/i, ['Let me look that up, {t}.', 'Searching now, {t}.']],
  [/\b(open|launch|start|play|music|shut ?down|restart|lock)\b/i, ['Right away, {t}.', 'Certainly, {t}.']],
  [/\b(remember|don't forget)\b/i, ['I will remember that, {t}.', 'Noted, {t}.']],
  [/\b(thank|thanks)\b/i, ['My pleasure, {t}.', 'Always, {t}.']],
  [/\b(hello|hi|hey|good (morning|afternoon|evening))\b/i, ['Hello, {t}.', 'Good to hear from you, {t}.']],
]

/** When you call him with a request: a quick acknowledgement fitting the request (or null for very short chit-chat). */
export function requestReply(text: string, title: string): string | null {
  const t = text.trim()
  if (t.split(/\s+/).length < 2) return null
  for (const [re, phrases] of RULES) if (re.test(t)) return pick(phrases).replace('{t}', title)
  return pick([`Right away, ${title}.`, `One moment, ${title}.`, `Certainly, ${title}.`, `On it, ${title}.`])
}
