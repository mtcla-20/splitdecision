/** Convert a date input into a close instant at the end of that date locally. */
export function deadlineTimestampForLocalDate(date: string): string | null {
  if (!date) return null
  const timestamp = new Date(`${date}T23:59:59.999`)
  if (Number.isNaN(timestamp.getTime())) throw new Error('Choose a valid decision deadline.')
  return timestamp.toISOString()
}
