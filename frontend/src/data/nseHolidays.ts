/** NSE trading holidays (weekdays the market is shut) with the occasion, the same list as
 * backend/config/nse_holidays.py. Add each new year's list when NSE publishes it. */
export const NSE_HOLIDAY_NAMES: Readonly<Record<string, string>> = {
  "2026-01-26": "Republic Day",
  "2026-03-04": "Holi",
  "2026-03-21": "Id-Ul-Fitr",
  "2026-04-03": "Good Friday",
  "2026-04-14": "Dr. Ambedkar Jayanti",
  "2026-05-01": "Maharashtra Day",
  "2026-08-15": "Independence Day",
  "2026-10-02": "Gandhi Jayanti",
  "2026-10-20": "Diwali (Laxmi Pujan)",
  "2026-11-24": "Guru Nanak Jayanti",
  "2026-12-25": "Christmas",
};
export const NSE_HOLIDAYS: ReadonlySet<string> = new Set(Object.keys(NSE_HOLIDAY_NAMES));

/** Today in India (yyyy-mm-dd). */
export function istToday(now = new Date()): Date {
  return new Date(now.getTime() + (now.getTimezoneOffset() + 330) * 60000);
}
const iso = (x: Date) => `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;

/** The next NSE holiday from today up to 3 days ahead (owner, 19 Dec 2026: "3 din pehle hi ane lag pop up sabse uppar"),
 * with how many days away it is (0 = today). */
export function upcomingHoliday(now = new Date()): { date: string; name: string; inDays: number } | null {
  const d = istToday(now);
  d.setHours(0, 0, 0, 0);
  for (let i = 0; i <= 3; i++) {
    const key = iso(d);
    if (NSE_HOLIDAY_NAMES[key]) return { date: key, name: NSE_HOLIDAY_NAMES[key], inDays: i };
    d.setDate(d.getDate() + 1);
  }
  return null;
}
