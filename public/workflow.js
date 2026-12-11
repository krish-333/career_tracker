const closed = new Set(['Rejected', 'Declined', 'Missed', 'Offer'])
const completed = new Set(['Completed', 'Assignment', 'Background check'])

export function dateAfter(date, days) {
  const value = new Date(date + 'T00:00:00Z')
  value.setUTCDate(value.getUTCDate() + days)
  return value.toISOString().slice(0, 10)
}

export function classify(row, today) {
  const { date, status, attendance, followUp } = row
  if (closed.has(status) || attendance === 'Did not attend') return ''
  if (followUp && followUp <= today) return 'due'
  if (status === 'Scheduled' || status === 'Next round') {
    if (date && date >= today && attendance !== 'Attended') return 'upcoming'
    if (date && date < today && attendance !== 'Attended') return 'review'
  }
  if (followUp) return ''
  if ((!date || date <= today) && (attendance === 'Attended' || completed.has(status))) return 'followup'
  if (date && date < today && status === 'Attendance unconfirmed') return 'review'
  return ''
}

export function outreachKey(date, email) {
  return date + '|' + email.trim().toLowerCase()
}
