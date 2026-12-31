export const SCHEDULED_JOBS = Object.freeze(["prices"]);

const WEEKDAYS = Object.freeze([
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
]);
const MINUTE_MS = 60_000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
const MINUTES_PER_HOUR = 60;
const DAYS_AROUND = 8;
const FALLBACK_ZONE = "UTC";

export function isTimeZone(name) {
  if (typeof name !== "string" || name === "") {
    return false;
  }
  try {
    return Boolean(
      new Intl.DateTimeFormat("en-US", { timeZone: name }).resolvedOptions()
        .timeZone,
    );
  } catch {
    return false;
  }
}

export function scheduleOf(settings, id) {
  const zone = settings.schedule_timezone;
  return {
    enabled: settings[`schedule_${id}_enabled`] === true,
    frequency: String(settings[`schedule_${id}_frequency`]),
    minute: Number(settings[`schedule_${id}_minute`]),
    time: String(settings[`schedule_${id}_time`]),
    timeZone: isTimeZone(zone) ? zone : FALLBACK_ZONE,
    weekday: String(settings[`schedule_${id}_weekday`]),
  };
}

const formatters = new Map();

function wallClock(timeZone, date) {
  if (!formatters.has(timeZone)) {
    formatters.set(
      timeZone,
      new Intl.DateTimeFormat("en-US", {
        day: "numeric",
        hour: "numeric",
        hourCycle: "h23",
        minute: "numeric",
        month: "numeric",
        second: "numeric",
        timeZone,
        year: "numeric",
      }),
    );
  }
  const parts = formatters.get(timeZone).formatToParts(date);
  return Object.fromEntries(
    parts
      .filter((part) => part.type !== "literal")
      .map((part) => [part.type, Number(part.value)]),
  );
}

function offsetAt(timeZone, ms) {
  const w = wallClock(timeZone, new Date(ms));
  const wall = Date.UTC(w.year, w.month - 1, w.day, w.hour, w.minute, w.second);
  return wall - (ms - (ms % 1000));
}

function momentOf(timeZone, wall) {
  const before = offsetAt(timeZone, wall - DAY_MS);
  const after = offsetAt(timeZone, wall + DAY_MS);
  const fits = [wall - before, wall - after].filter(
    (ms) => ms + offsetAt(timeZone, ms) === wall,
  );
  return fits.length > 0 ? Math.min(...fits) : wall - before;
}

function momentsAround(schedule, now) {
  const today = wallClock(schedule.timeZone, now);
  const [hour, minute] = schedule.time.split(":").map(Number);
  const moments = [];
  for (let k = -DAYS_AROUND; k <= DAYS_AROUND; k += 1) {
    const day = new Date(Date.UTC(today.year, today.month - 1, today.day + k));
    const weekday = WEEKDAYS[day.getUTCDay()];
    if (schedule.frequency === "weekly" && weekday !== schedule.weekday) {
      continue;
    }
    const wall = Date.UTC(
      day.getUTCFullYear(),
      day.getUTCMonth(),
      day.getUTCDate(),
      hour,
      minute,
    );
    moments.push(momentOf(schedule.timeZone, wall));
  }
  return moments;
}

function latestHourly(schedule, now) {
  const floor = now.getTime() - (now.getTime() % MINUTE_MS);
  const local = wallClock(schedule.timeZone, now).minute;
  const back = (local - schedule.minute + MINUTES_PER_HOUR) % MINUTES_PER_HOUR;
  return floor - back * MINUTE_MS;
}

export function latestMoment(schedule, now) {
  if (!schedule.enabled) {
    return null;
  }
  if (schedule.frequency === "hourly") {
    return new Date(latestHourly(schedule, now));
  }
  const past = momentsAround(schedule, now).filter((ms) => ms <= now.getTime());
  return past.length > 0 ? new Date(Math.max(...past)) : null;
}

export function nextMoment(schedule, now) {
  if (!schedule.enabled) {
    return null;
  }
  if (schedule.frequency === "hourly") {
    return new Date(latestHourly(schedule, now) + HOUR_MS);
  }
  const ahead = momentsAround(schedule, now).filter((ms) => ms > now.getTime());
  return ahead.length > 0 ? new Date(Math.min(...ahead)) : null;
}

export function dueMoment(schedule, after, now) {
  const latest = latestMoment(schedule, now);
  if (!latest) {
    return null;
  }
  if (after && latest.getTime() <= new Date(after).getTime()) {
    return null;
  }
  return latest;
}

const pad = (n) => String(n).padStart(2, "0");
const capitalized = (word) => word.charAt(0).toUpperCase() + word.slice(1);

export function scheduleWords(schedule) {
  if (!schedule.enabled) {
    return "Off";
  }
  if (schedule.frequency === "hourly") {
    return `Every hour at :${pad(schedule.minute)}, store time (${schedule.timeZone})`;
  }
  if (schedule.frequency === "weekly") {
    return `Weekly on ${capitalized(schedule.weekday)} at ${schedule.time}, ${schedule.timeZone}`;
  }
  return `Daily at ${schedule.time}, ${schedule.timeZone}`;
}

export function jobsWithSchedules(runs, settings) {
  return SCHEDULED_JOBS.map((id) => ({
    ...(runs.find((run) => run.id === id) ?? { id }),
    schedule: scheduleOf(settings, id),
  }));
}
