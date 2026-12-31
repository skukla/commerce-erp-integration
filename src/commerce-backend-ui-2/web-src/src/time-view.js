const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

const LOCALE = "en-US";

function dayKey(date, timeZone) {
  return new Intl.DateTimeFormat("en-CA", {
    day: "2-digit",
    month: "2-digit",
    timeZone,
    year: "numeric",
  }).format(date);
}

export function dayOf(iso, timeZone) {
  return dayKey(new Date(iso), timeZone);
}

export function dateText(iso, timeZone) {
  return new Intl.DateTimeFormat(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone,
    year: "numeric",
  }).format(new Date(iso));
}

export function clockTime(iso, timeZone) {
  return new Intl.DateTimeFormat(LOCALE, {
    hour: "numeric",
    minute: "2-digit",
    timeZone,
  }).format(new Date(iso));
}

function shortDate(date, timeZone) {
  return new Intl.DateTimeFormat(LOCALE, {
    day: "numeric",
    month: "short",
    timeZone,
  }).format(date);
}

export function sameDay(a, b, timeZone) {
  return dayKey(new Date(a), timeZone) === dayKey(new Date(b), timeZone);
}

export function whenText(iso, now, timeZone) {
  const time = clockTime(iso, timeZone);
  return sameDay(iso, now, timeZone)
    ? time
    : `${shortDate(new Date(iso), timeZone)}, ${time}`;
}

export function dayAndTime(iso, now, timeZone) {
  const time = clockTime(iso, timeZone);
  if (sameDay(iso, now, timeZone)) {
    return `today at ${time}`;
  }
  if (sameDay(iso, new Date(now.getTime() - DAY), timeZone)) {
    return `yesterday at ${time}`;
  }
  return `${shortDate(new Date(iso), timeZone)} at ${time}`;
}

export function ago(iso, now) {
  const gone = now.getTime() - Date.parse(iso);
  if (gone < MINUTE) {
    return "just now";
  }
  if (gone < HOUR) {
    return plural(Math.floor(gone / MINUTE), "minute");
  }
  if (gone < DAY) {
    return plural(Math.floor(gone / HOUR), "hour");
  }
  return plural(Math.floor(gone / DAY), "day");
}

const plural = (count, unit) => `${count} ${unit}${count === 1 ? "" : "s"} ago`;
