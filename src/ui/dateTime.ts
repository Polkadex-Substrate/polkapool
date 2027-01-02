// A date a person cannot misread: the month is a word and the time zone is named (#551).
const format = new Intl.DateTimeFormat('en-US', {
  year: 'numeric', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZoneName: 'short',
});

/** A moment in the visitor's own time zone, for example "Jan 2, 2027, 7:48 PM CST". */
export const dateTimeText = (ms: number): string => format.format(new Date(ms));
