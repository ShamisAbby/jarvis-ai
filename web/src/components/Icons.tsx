const S = { width: 22, height: 22, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }

export const MicIcon = ({ size = 22 }: { size?: number }) => (
  <svg {...S} width={size} height={size} aria-hidden="true"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3M8 21h8" /></svg>
)
export const SendIcon = () => (
  <svg {...S} aria-hidden="true"><path d="M4 12l16-8-6 16-2.5-6.5L4 12z" /></svg>
)
export const StopIcon = () => (
  <svg {...S} aria-hidden="true"><rect x="6" y="6" width="12" height="12" rx="1.5" /></svg>
)
export const CloseIcon = () => (
  <svg {...S} aria-hidden="true"><path d="M6 6l12 12M18 6L6 18" /></svg>
)
export const PaperclipIcon = () => (
  <svg {...S} aria-hidden="true"><path d="M20 11.5l-8.2 8.2a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8" /></svg>
)

/** Weather glyph keyed on WMO code. */
export function WeatherIcon({ code, day = true, size = 84 }: { code: number; day?: boolean; size?: number }) {
  const sun = code <= 1
  const rain = (code >= 51 && code <= 67) || (code >= 80 && code <= 82)
  const storm = code >= 95
  const snow = (code >= 71 && code <= 77) || code === 85 || code === 86
  const fog = code === 45 || code === 48
  return (
    <svg width={size} height={size * 0.8} viewBox="0 0 100 80" fill="none" stroke="currentColor" strokeWidth="4" strokeLinecap="round" style={{ color: 'var(--c)', filter: 'drop-shadow(0 0 6px var(--c-soft))' }} aria-hidden="true">
      {sun && day && (
        <g>
          <circle cx="50" cy="38" r="15" />
          {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
            <line key={a} x1={50 + Math.cos((a * Math.PI) / 180) * 22} y1={38 + Math.sin((a * Math.PI) / 180) * 22} x2={50 + Math.cos((a * Math.PI) / 180) * 30} y2={38 + Math.sin((a * Math.PI) / 180) * 30} />
          ))}
        </g>
      )}
      {sun && !day && <path d="M62 20a20 20 0 1 0 12 32 16 16 0 0 1-12-32z" />}
      {!sun && (
        <g>
          {code === 2 && (day ? <circle cx="66" cy="22" r="11" /> : <path d="M70 8a13 13 0 1 0 8 21 10 10 0 0 1-8-21z" />)}
          <path d="M26 58h46a14 14 0 0 0 0-28 20 20 0 0 0-38-4 15 15 0 0 0-8 32z" fill="rgba(0,30,45,.6)" />
          {rain && [34, 50, 66].map((x) => <line key={x} x1={x} y1="64" x2={x - 4} y2="76" />)}
          {snow && [34, 50, 66].map((x) => <circle key={x} cx={x} cy="70" r="2.5" />)}
          {storm && <path d="M52 60l-8 12h10l-6 10" />}
          {fog && <path d="M20 68h60M28 76h44" />}
        </g>
      )}
    </svg>
  )
}
