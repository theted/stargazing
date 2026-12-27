// "Tonight": ten in the evening, local mean solar time, on the current evening at a place.

const HOUR = 3600000;
const DAWN_HOUR = 6;

export const eveningOf = (date, longitudeDeg) => {
  const offset = (longitudeDeg / 15) * HOUR;
  // Until dawn it is still the night that began yesterday; after it, the one to come.
  const local = new Date(date.getTime() + offset - DAWN_HOUR * HOUR);
  return new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), 22) - offset);
};
