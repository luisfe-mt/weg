/** A calendar day where the learner is. "Today", "a day" and "new per day" all mean this. */
export interface LocalDay {
  /** YYYY-MM-DD in local time, so keys sort by date. */
  key: string;
  /** Minutes ahead of UTC (Germany: 60 in winter, 120 in summer). Gives the engine midnight. */
  utcOffsetMinutes: number;
}

export interface Clock {
  now(): Date;
  /** The local day of `at`, by default of now. The offset is the one in force at that instant. */
  localDay(at?: Date): LocalDay;
}

/** An instant in UTC as written by Date.toISOString(). Stored data uses this, never local time. */
export type IsoTime = string;
