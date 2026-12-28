// What the functions take and do, for the list that comes up while a formula is typed.
const LINES = `ABS|number|Without its sign
AND|condition1, [condition2], …|TRUE when all are true
ADDRESS|row, column, [kind], [a1], [sheet]|The name of a cell, as text
AVERAGE|number1, [number2], …|The mean of the numbers
AVERAGEIF|range, criterion, [average_range]|The mean of those that fit
AVERAGEIFS|average_range, range1, criterion1, …|The mean of those that fit all
BYCOL|range, lambda|One result for each column
BYROW|range, lambda|One result for each row
CEILING|number, multiple|Up to the next multiple
CHAR|number|The character with this code
CHOOSE|index, value1, [value2], …|One of the values, by its number
CHOOSECOLS|range, column1, …|Only these columns
CHOOSEROWS|range, row1, …|Only these rows
CLEAN|text|Without characters that can't be printed
CODE|text|The code of the first character
COLUMN|[cell]|The number of the column
COLUMNS|range|How many columns
CONCAT|text1, [text2], …|Joins texts
COUNT|value1, [value2], …|How many are numbers
COUNTA|value1, [value2], …|How many aren't empty
COUNTBLANK|range|How many are empty
COUNTIF|range, criterion|How many fit
COUNTIFS|range1, criterion1, …|How many fit all
DATE|year, month, day|A date from its parts
DATEDIF|start, end, unit|Between two dates: "Y", "M" or "D"
DATEVALUE|text|The date in a text
DAY|date|The day of the month
DAYS|end, start|Days between two dates
DOLLAR|number, [decimals]|As money, in text
DROP|range, rows, [columns]|Without the first or last rows
EDATE|date, months|The same day some months later
EOMONTH|date, months|The last day of the month
EXACT|text1, text2|TRUE when they are the same
EXP|number|e to this power
FILTER|range, include, [if_empty]|Only the rows that fit
FIND|what, within, [from]|Where a text is in another, with the same case
FIXED|number, [decimals], [no_commas]|Rounded, in text
FLOOR|number, multiple|Down to the last multiple
FORMULATEXT|cell|The formula of a cell, as text
HLOOKUP|value, range, row, [near]|Looks in the first row, gives one below
HOUR|time|The hour
HSTACK|range1, [range2], …|Side by side
HYPERLINK|address, [text]|A link
IF|condition, if_true, [if_false]|One or the other
IFERROR|value, if_error|Another value in place of an error
IFNA|value, if_na|Another value in place of #N/A
IFS|condition1, value1, …|The value of the first that is true
INDEX|range, row, [column]|The value at a place in a range
INDIRECT|text, [a1]|The cell a text names
INT|number|Down to a whole number
ISBLANK|value|TRUE when it is empty
ISERROR|value|TRUE for an error
ISNUMBER|value|TRUE for a number
ISTEXT|value|TRUE for text
LAMBDA|name, …, formula|A function of your own
LARGE|range, k|The k-th largest
LEFT|text, [count]|The first characters
LEN|text|How many characters
LET|name1, value1, …, formula|Names for parts of a formula
LN|number|The natural logarithm
LOG|number, [base]|The logarithm
LOOKUP|value, range, [result]|Looks in a sorted row or column
LOWER|text|In lower case
MAKEARRAY|rows, columns, lambda|A grid from a function
MAP|range, …, lambda|Each cell changed by a function
MATCH|value, range, [kind]|The place of a value in a range
MAX|number1, [number2], …|The largest
MAXIFS|max_range, range1, criterion1, …|The largest of those that fit
MEDIAN|number1, [number2], …|The one in the middle
MID|text, from, count|Characters from the middle
MIN|number1, [number2], …|The smallest
MINIFS|min_range, range1, criterion1, …|The smallest of those that fit
MINUTE|time|The minute
MOD|number, divisor|What is left after dividing
MODE|number1, [number2], …|The one there most often
MONTH|date|The month, from 1
MROUND|number, multiple|To the nearest multiple
NA||The error #N/A
NETWORKDAYS|start, end, [holidays]|Working days between two dates
NOT|condition|The opposite
NOW||The date and time now
NUMBERVALUE|text, [decimal], [group]|The number in a text
OFFSET|cell, rows, columns, [height], [width]|A range that far from a cell
OR|condition1, [condition2], …|TRUE when one is true
PERCENTILE|range, k|The value below which that share is
PI||3.14159…
POWER|number, power|A number to a power
PRODUCT|number1, [number2], …|All multiplied
PROPER|text|Each Word With A Capital
QUARTILE|range, quarter|The value at a quarter
QUOTIENT|number, divisor|The whole part of dividing
RAND||A chance number from 0 to 1
RANDARRAY|[rows], [columns], [min], [max], [whole]|Many chance numbers
RANDBETWEEN|low, high|A whole chance number
RANK|number, range, [ascending]|Its place among the others
REDUCE|start, range, lambda|All cells into one value
REGEXEXTRACT|text, pattern|The part that fits a pattern
REGEXMATCH|text, pattern|TRUE when it fits a pattern
REGEXREPLACE|text, pattern, new|Changes what fits a pattern
REPLACE|text, from, count, new|Changes characters by their place
REPT|text, times|The text many times
RIGHT|text, [count]|The last characters
ROUND|number, decimals|Rounded
ROUNDDOWN|number, decimals|Rounded toward zero
ROUNDUP|number, decimals|Rounded away from zero
ROW|[cell]|The number of the row
ROWS|range|How many rows
SCAN|start, range, lambda|Each step on the way to one value
SEARCH|what, within, [from]|Where a text is in another, any case
SECOND|time|The second
SEQUENCE|rows, [columns], [start], [step]|Numbers one after another
SMALL|range, k|The k-th smallest
SORT|range, [by_column], [order]|Sorted rows
SORTBY|range, by_range1, [order1], …|Sorted by other cells
SPLIT|text, delimiter|A text in parts
SQRT|number|The square root
STDEV|number1, [number2], …|How far numbers are apart
SUBSTITUTE|text, old, new, [which]|Changes a text in a text
SUBTOTAL|function, range1, …|A total without other subtotals
SUM|number1, [number2], …|Adds numbers
SUMIF|range, criterion, [sum_range]|Adds those that fit
SUMIFS|sum_range, range1, criterion1, …|Adds those that fit all
SUMPRODUCT|range1, [range2], …|Multiplies row by row, and adds
SWITCH|value, case1, result1, …, [other]|The result of the case that fits
TAKE|range, rows, [columns]|Only the first or last rows
TEXT|value, format|A number as text, such as "0.00"
TEXTAFTER|text, delimiter, [which]|What is after a mark
TEXTBEFORE|text, delimiter, [which]|What is before a mark
TEXTJOIN|delimiter, skip_empty, text1, …|Joins texts with a mark between
TEXTSPLIT|text, column_mark, [row_mark]|A text in columns and rows
TIME|hour, minute, second|A time from its parts
TOCOL|range, [skip]|All in one column
TODAY||The date today
TOROW|range, [skip]|All in one row
TRANSPOSE|range|Rows as columns
TRIM|text|Without spaces at the ends
TRUNC|number, [decimals]|Cut off after some decimals
UNIQUE|range, [by_column], [once]|Each value once
UPPER|text|IN UPPER CASE
VALUE|text|The number in a text
VLOOKUP|value, range, column, [near]|Looks in the first column, gives one beside it
VSTACK|range1, [range2], …|Below each other
WEEKDAY|date, [kind]|The day of the week, from 1
WEEKNUM|date, [kind]|The week of the year
WORKDAY|start, days, [holidays]|A date some working days later
WRAPROWS|range, count|A list in rows
XLOOKUP|value, look_in, give, [if_none], [match], [order]|Looks in one range, gives from another
XMATCH|value, range, [match], [order]|The place of a value in a range
XOR|condition1, [condition2], …|TRUE when an odd number is true
YEAR|date|The year`;

export interface Hint {
  name: string;
  takes: string;
  does: string;
}
let all: Map<string, Hint> | null = null;
export const hintOf = (name: string): Hint | undefined =>
  (all ??= new Map(LINES.split("\n").map((line) => {
    const [own, takes, does] = line.split("|") as [string, string, string];
    return [own, { name: own, takes, does }];
  }))).get(name);
