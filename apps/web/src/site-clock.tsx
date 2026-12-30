import { useEffect, useState } from "react";

/** Format an instant in the service centre's configured timezone, including DST. */
export function siteClockLabel(instant: Date, timeZone: string): string | null {
  try {
    const parts = new Intl.DateTimeFormat("en-GB", {
      timeZone, hour: "2-digit", minute: "2-digit", hourCycle: "h23",
      timeZoneName: "shortOffset",
    }).formatToParts(instant);
    const part = (type: Intl.DateTimeFormatPartTypes) => parts.find(item => item.type === type)?.value;
    const offset = part("timeZoneName")?.replace(/^GMT/, "UTC") ?? "";
    if (!part("hour") || !part("minute") || !offset.startsWith("UTC")) return null;
    return `${part("hour")}:${part("minute")} · ${offset === "UTC" ? "UTC+0" : offset}`;
  } catch {
    return null;
  }
}

export function SiteClock({ timeZone }: { timeZone: string }) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(new Date()), 15_000);
    return () => window.clearInterval(timer);
  }, []);
  const label = siteClockLabel(now, timeZone);
  return label
    ? <time dateTime={now.toISOString()} title={`Service centre time · ${timeZone}`} aria-label={`Service centre time ${label}`}>{label}</time>
    : <span>Service centre time unavailable</span>;
}
