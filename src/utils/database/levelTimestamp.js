// Leveling uses epoch milliseconds for cooldowns. PostgreSQL's last_message
// column is a TIMESTAMP, so pass a Date to pg instead of the raw number.
export function levelTimestampMillis(value) {
    let milliseconds = 0;
    if (value instanceof Date) milliseconds = value.getTime();
    else if (typeof value === 'number') milliseconds = value;
    else if (typeof value === 'string' && value.trim()) {
        const text = value.trim();
        milliseconds = /^\d+$/.test(text) ? Number(text) : /^\d{4}-\d{2}-\d{2}[T ]/.test(text) ? Date.parse(text) : 0;
    }
    return Number.isFinite(milliseconds) && milliseconds >= 0 && milliseconds <= 8.64e15
        ? Math.trunc(milliseconds) : 0;
}

export function levelTimestampDate(value) {
    return new Date(levelTimestampMillis(value));
}
