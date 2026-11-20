// BS 4142:2014+A1:2019 and ISO 9613 constants and helpers, kept out of the React component so they can be tested.

// BS 4142 reference time intervals: 1 h by day, 15 min at night.
export const referenceMinutes = (period) => (period === "day" ? 60 : 15);

// On-time correction for a source operating `minutes` within the reference time interval.
export function onTimeCorrection(period, minutes) {
  const reference = referenceMinutes(period);
  const onTime = Math.min(Math.max(minutes, 0), reference);
  return onTime > 0 ? 10 * Math.log10(onTime / reference) : Number.NEGATIVE_INFINITY;
}

// Atmospheric absorption, dB/m, 63 Hz to 8 kHz: ISO 9613-1 values as tabulated in ISO 9613-2 Table 2 for 10 °C, 70 % RH.
export const atmosphericRate = [0.0001, 0.0004, 0.0010, 0.0019, 0.0037, 0.0097, 0.0328, 0.117];
