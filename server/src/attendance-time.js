export const COMPANY_TIME_ZONE = 'America/New_York';
export const SHIFT_START = process.env.SHIFT_START || '09:00';
export const LATE_GRACE_MINUTES = Number(process.env.LATE_GRACE_MINUTES || 0);

export function dateKeyInTimeZone(date, timeZone = COMPANY_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(part => [part.type, part.value]));
  return `${value.year}-${value.month}-${value.day}`;
}

export function localMinutesInTimeZone(date, timeZone = COMPANY_TIME_ZONE) {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone,
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(date);
  const value = Object.fromEntries(parts.map(part => [part.type, Number(part.value)]));
  return value.hour * 60 + value.minute;
}

export function lateMinutes(date, shiftStart = SHIFT_START, graceMinutes = LATE_GRACE_MINUTES) {
  const [hour, minute] = shiftStart.split(':').map(Number);
  return Math.max(0, localMinutesInTimeZone(date) - (hour * 60 + minute + graceMinutes));
}

export function observedUsFederalHolidays(year) {
  const observed = new Map();
  const add = (name, month, day) => {
    const date = new Date(Date.UTC(year, month - 1, day));
    const weekday = date.getUTCDay();
    if (weekday === 6) date.setUTCDate(date.getUTCDate() - 1);
    if (weekday === 0) date.setUTCDate(date.getUTCDate() + 1);
    observed.set(date.toISOString().slice(0, 10), name);
  };
  const nthWeekday = (month, weekday, nth) => {
    const firstWeekday = new Date(Date.UTC(year, month - 1, 1)).getUTCDay();
    return 1 + ((weekday - firstWeekday + 7) % 7) + 7 * (nth - 1);
  };
  const lastWeekday = (month, weekday) => {
    const lastDate = new Date(Date.UTC(year, month, 0)).getUTCDate();
    const lastDay = new Date(Date.UTC(year, month - 1, lastDate)).getUTCDay();
    return lastDate - ((lastDay - weekday + 7) % 7);
  };
  add("New Year's Day", 1, 1);
  observed.set(`${year}-${String(1).padStart(2, '0')}-${String(nthWeekday(1, 1, 3)).padStart(2, '0')}`, 'Martin Luther King Jr. Day');
  observed.set(`${year}-02-${String(nthWeekday(2, 1, 3)).padStart(2, '0')}`, "Presidents' Day");
  observed.set(`${year}-05-${String(lastWeekday(5, 1)).padStart(2, '0')}`, 'Memorial Day');
  add('Juneteenth', 6, 19);
  add('Independence Day', 7, 4);
  observed.set(`${year}-09-${String(nthWeekday(9, 1, 1)).padStart(2, '0')}`, 'Labor Day');
  observed.set(`${year}-10-${String(nthWeekday(10, 1, 2)).padStart(2, '0')}`, 'Columbus Day');
  add('Veterans Day', 11, 11);
  observed.set(`${year}-11-${String(nthWeekday(11, 4, 4)).padStart(2, '0')}`, 'Thanksgiving Day');
  add('Christmas Day', 12, 25);
  return Object.fromEntries(observed);
}
