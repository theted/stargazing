// "Tonight": ten in the evening, local mean solar time, on the current evening at a place.

const HOUR = 3600000;
export const NIGHT_HOURS = 8;

export const eveningOf = (date, longitudeDeg) => {
  const offset = (longitudeDeg / 15) * HOUR;
  // Before noon still belongs to the night that began yesterday evening.
  const local = new Date(date.getTime() + offset - 12 * HOUR);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 22) - offset);
};
