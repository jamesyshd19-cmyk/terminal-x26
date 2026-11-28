// Consume the projected values directly so the reader and projector share a numeric result.
export function attendanceView(snapshot) {
  const slide = snapshot.slide;
  if (!slide?.chart || !slide.query) return null;
  return {
    sessionId:snapshot.sessionId, dataset:snapshot.dataset?.name, revision:snapshot.revision,
    metric:slide.chart.metric, unit:slide.chart.unit, groupBy:slide.query.groupBy,
    scope:Object.values(slide.query.filters || {}).join(', ') || 'All rows',
    rows:slide.chart.bars, title:slide.chart.metricLabel
  };
}

export function baselineDelta(current, baseline, row) {
  if (!baseline || ['sessionId','dataset','metric','unit','groupBy'].some(key => current[key] !== baseline[key])) return null;
  const previous = baseline.rows.find(item => item.label === row.label);
  if (!Number.isFinite(previous?.value) || !Number.isFinite(row.value)) return null;
  const change = Math.round((row.value - previous.value)*10)/10;
  const number = new Intl.NumberFormat('en',{signDisplay:'exceptZero'}).format(change);
  return current.unit === 'percent' ? number+' percentage point'+(Math.abs(change) === 1 ? '' : 's') : number;
}

export function registrationScenario(metric, row, additional, checkedIn) {
  if (!['check_in_rate','no_show_rate'].includes(metric) ||
      ![row.numerator,row.denominator,additional,checkedIn].every(n => Number.isSafeInteger(n) && n >= 0) ||
      checkedIn > additional || row.numerator > row.denominator) return null;
  const numerator = row.numerator + (metric === 'check_in_rate' ? checkedIn : additional-checkedIn);
  const denominator = row.denominator + additional;
  if (!denominator || !Number.isSafeInteger(denominator)) return null;
  return {numerator,denominator,percent:Math.round(numerator/denominator*1000)/10+'%'};
}
